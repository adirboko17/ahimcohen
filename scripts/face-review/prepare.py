"""Prepare a private face-swap draft using pose-matched portraits of one model.

Usage: python prepare.py SOURCE REFERENCE_FILE_OR_DIR SEGMENTER_MODEL OUTPUT.webp
An unsuitable pair exits with status 2 and does not produce a new draft.
"""
import argparse
from dataclasses import dataclass
from pathlib import Path
import os
import sys
import tempfile
import subprocess

import cv2
import mediapipe as mp
import numpy as np
from PIL import Image, ImageOps
from scipy.spatial import Delaunay
from scipy.interpolate import RBFInterpolator



class NeedsReview(ValueError):
    def admin_reason(self):
        detail = str(self)
        if any(word in detail.lower() for word in ("protected outlines", "framing", "fixed context")):
            return "לא נמצאה התאמה אמינה של קווי המתאר הקבועים בין המקור לתמונת ההחלפה."
        if any(word in detail.lower() for word in ("patch", "silhouette", "internal check", "facial detail")):
            return "לא ניתן היה לאמת את מיקום התווים הפנימיים ביחס לקו הפנים הגלויות."
        if any(word in detail.lower() for word in ("partial features", "visible identity", "exposed face")):
            return "אזור הפנים שניתן לערוך קטן מדי לשילוב ברור של דוגמן האתר."
        if "registration" in detail or "registered" in detail or "framing" in detail.lower():
            return "לא נמצאו מספיק פרטים קבועים סביב הפנים ליישור אמין מול צילום המקור."
        if "Visible face geometry" in detail:
            return "מיקום תווי הפנים הגלויים בתמונת ההחלפה לא תאם מספיק לצילום המקור."
        if "visible skin" in detail or "visible face to transfer" in detail or "meaningful visible edit" in detail:
            return "אזור הפנים הגלוי קטן מדי להחלפה ברורה תוך שמירה על המוצר."
        if "Expected one" in detail or "cut by the edge" in detail:
            return "נדרש צילום שבו נראים פנים שלמים וברורים של אדם אחד."
        if "drifted" in detail:
            return "זווית הראש או כיוון המבט השתנו בהחלפה. נדרשת התאמה נוספת."
        if "obscured" in detail:
            return "לא ניתן היה לשלב בביטחון את אזור העיניים, האף או הפה."
        if "compatible angle" in detail:
            return "נדרש צילום ייחוס של דוגמן האתר בזווית מתאימה."
        return "הצילום דורש בדיקה פרטנית לפני עריכת הפנים."


def read_photo(path):
    with Image.open(path) as image:
        image = ImageOps.exif_transpose(image)
        if 'A' in image.getbands() and image.getchannel('A').getextrema()[0] < 255:
            raise NeedsReview("Transparent photo requires a separate review")
        return np.asarray(image.convert("RGB"))


@dataclass
class Face:
    rgb: np.ndarray
    points: np.ndarray
    skin: np.ndarray
    origin: tuple
    pose: np.ndarray
    appearance: np.ndarray


def analyze(rgb, mesh, segmenter):
    height, width = rgb.shape[:2]
    ratio = min(1, 1000 / max(height, width))
    preview = cv2.resize(rgb, None, fx=ratio, fy=ratio, interpolation=cv2.INTER_AREA)
    faces = mesh.process(preview).multi_face_landmarks or []
    if len(faces) != 1:
        raise NeedsReview(f"Expected one visible face, found {len(faces)}")
    xyz = np.array([[p.x*width, p.y*height, p.z*width] for p in faces[0].landmark], np.float32)
    points = xyz[:, :2].copy()
    left, top = points.min(axis=0)
    right, bottom = points.max(axis=0)
    size = max(right-left, bottom-top)
    if min(right-left, bottom-top) < 85 or min(left, top, width-right, height-bottom) < 0:
        raise NeedsReview("Face too small or cut by the edge of the photo")
    # Crop for segmentation, while preserving the original photo resolution for compositing.
    x, y = max(0, int(left-.3*size)), max(0, int(top-.3*size))
    crop = rgb[y:min(height, int(bottom+.3*size)+1), x:min(width, int(right+.3*size)+1)]
    region = cv2.resize(crop, (384, 384), interpolation=cv2.INTER_AREA)
    result = segmenter.segment(mp.Image(image_format=mp.ImageFormat.SRGB, data=region))
    skin = cv2.resize(result.confidence_masks[3].numpy_view(), (crop.shape[1], crop.shape[0]))
    points -= [x, y]
    # Eye depth difference and brow-to-chin depth encode yaw and pitch independent of scale/roll.
    across = xyz[263]-xyz[33]
    vertical = xyz[152]-xyz[9]
    pose = np.array([np.arctan2(across[2], np.linalg.norm(across[:2])),
                     np.arctan2(vertical[2], np.linalg.norm(vertical[:2]))])
    eyes = points[[33, 263]]
    horizontal = (eyes[1] - eyes[0]) / np.linalg.norm(eyes[1] - eyes[0])
    basis = np.array([horizontal, [-horizontal[1], horizontal[0]]]).T
    shape = (points[[1, 13, 152]] - eyes.mean(axis=0)) @ basis / np.linalg.norm(eyes[1] - eyes[0])
    gaze = [(points[iris] - (points[a]+points[b])/2) @ basis / np.linalg.norm(points[a]-points[b])
            for iris, a, b in [(468, 33, 133), (473, 362, 263)]]
    appearance = np.concatenate((shape.ravel(), np.asarray(gaze).ravel()))
    return Face(crop, points, skin, (x, y), pose, appearance)


def anchors(points):
    # Follow the silhouette and the centers of features, preserving the model's
    # individual eye, nose and lip shapes between these control points.
    oval = sorted({a for edge in mp.solutions.face_mesh.FACEMESH_FACE_OVAL for a in edge})
    features = [33, 133, 362, 263, 70, 105, 107, 336, 334, 300, 168,
                1, 98, 327, 61, 291, 13, 17, 205, 425]
    return points[oval + features]


def sample_reference(source, reference):
    dest, src = anchors(source.points), anchors(reference.points)
    # Give each eye an undistorted local coordinate frame. Otherwise a raised
    # brow or a lower cheek in the target can stretch one eyelid into a wedge.
    for first, last, ring in [(33, 133, [159, 145, 160, 144]), (362, 263, [386, 374, 385, 380])]:
        r, t = reference.points, source.points
        r_axis, t_axis = r[last]-r[first], t[last]-t[first]
        real = np.dot(r_axis, t_axis) / np.dot(r_axis, r_axis)
        imag = (r_axis[0]*t_axis[1] - r_axis[1]*t_axis[0]) / np.dot(r_axis, r_axis)
        rotation = np.float32([[real, imag], [-imag, real]])
        dest = np.vstack((dest, (r[ring]-r[first]) @ rotation + t[first]))
        src = np.vstack((src, r[ring]))
    height, width = source.skin.shape
    maps = np.full((height, width, 2), -1, np.float32)
    # A single mesh topology for both images, with inverted triangles left protected.
    for indices in Delaunay(dest).simplices:
        a, b = dest[indices], src[indices]
        matrix = cv2.getAffineTransform(a, b)
        if np.linalg.det(matrix[:, :2]) <= 0:
            continue
        x, y, w, h = cv2.boundingRect(a)
        local = a - [x, y]
        inside = np.zeros((h, w), np.uint8)
        cv2.fillConvexPoly(inside, np.rint(local).astype(np.int32), 1)
        yy, xx = np.nonzero(inside)
        xx += x
        yy += y
        maps[yy, xx] = np.column_stack((xx, yy)) @ matrix[:, :2].T + matrix[:, 2]
    def warp(image):
        return cv2.remap(image, maps, None, cv2.INTER_LINEAR, borderMode=cv2.BORDER_CONSTANT)
    return warp(reference.rgb), warp(reference.skin)


def composite(source, reference):
    donor, donor_skin = sample_reference(source, reference)
    extent = np.ptp(source.points[:, 0])
    allowed = np.uint8((source.skin > .82) & (donor_skin > .82))
    distance = cv2.distanceTransform(allowed, cv2.DIST_L2, 5)
    # Erode into skin first. Only feather inwards, keeping product/ear edges untouched.
    alpha = np.clip((distance - max(2, extent*.023)) / max(3, extent*.052), 0, 1)
    alpha = alpha * alpha * (3 - 2 * alpha)
    core = np.rint(source.points[[159, 386, 1, 13]]).astype(int)
    if min(alpha[y, x] for x, y in core) < .85:
        raise NeedsReview("Eye, nose or mouth is obscured or outside the reliable edit region")
    # Transfer low-frequency illumination in Lab. Weight the blur by the joint
    # skin mask so a dark brim or a bright jacket cannot tint the face.
    original = cv2.cvtColor(source.rgb.astype(np.float32)/255, cv2.COLOR_RGB2Lab)
    candidate = cv2.cvtColor(donor.astype(np.float32)/255, cv2.COLOR_RGB2Lab)
    sigma = max(3, extent * .085)
    def broad(array):
        scale = min(1, 3/sigma)
        small = cv2.resize(array, None, fx=scale, fy=scale, interpolation=cv2.INTER_AREA)
        filtered = cv2.GaussianBlur(small, (0, 0), sigma*scale)
        return cv2.resize(filtered, (array.shape[1], array.shape[0]))
    weight = allowed.astype(np.float32)
    correction = broad((original-candidate)*weight[..., None]) / np.maximum(.001, broad(weight))[..., None]
    # Large positive shifts turn the donor's stubble grey on a clean-shaven
    # target. Preserve dark texture while retaining cast shadows from the source.
    correction[..., 0] = np.clip(correction[..., 0], -35, 12)
    candidate += correction * np.float32([1, .90, .90])
    toned = 255*cv2.cvtColor(candidate, cv2.COLOR_Lab2RGB)
    pixels = np.rint(source.rgb + (toned-source.rgb)*alpha[..., None]).clip(0, 255).astype(np.uint8)
    return pixels, alpha


def vision_options(model):
    options = mp.tasks.vision.ImageSegmenterOptions(
        base_options=mp.tasks.BaseOptions(model_asset_buffer=model.read_bytes()),
        output_confidence_masks=True, output_category_mask=False)
    return options


def prepare(photo, references, model, output):
    if photo.resolve() == output.resolve():
        raise ValueError("Choose a separate draft output")
    original = read_photo(photo)
    with mp.solutions.face_mesh.FaceMesh(static_image_mode=True, max_num_faces=2, refine_landmarks=True,
                                         min_detection_confidence=.65) as mesh, \
            mp.tasks.vision.ImageSegmenter.create_from_options(vision_options(model)) as segmenter:
        target = analyze(original, mesh, segmenter)
        matches = []
        portraits = sorted(references.iterdir()) if references.is_dir() else [references]
        for file in portraits:
            if file.suffix.lower() not in {".jpg", ".jpeg", ".png", ".webp"}:
                continue
            try:
                actor = analyze(read_photo(file), mesh, segmenter)
            except NeedsReview:
                continue
            delta = np.abs(actor.pose-target.pose)
            if max(delta) < np.deg2rad(15):
                score = np.linalg.norm(delta) + 1.2*np.linalg.norm(actor.appearance-target.appearance)
                matches.append((score, file, actor))
        failures = []
        for _, file, actor in sorted(matches, key=lambda row: row[0]):
            try:
                pixels, alpha = composite(target, actor)
                checked = analyze(pixels, mesh, segmenter)
                gaze_error = np.max(np.abs(checked.appearance[-4:] - target.appearance[-4:]))
                if gaze_error > .16 or np.max(np.abs(checked.pose-target.pose)) > np.deg2rad(10):
                    raise NeedsReview("Head angle or gaze drifted after compositing")
                break
            except NeedsReview as error:
                failures.append(str(error))
                continue
        else:
            raise NeedsReview(", ".join(dict.fromkeys(failures)) or "No reference at a compatible angle")
    x, y = target.origin
    h, w = pixels.shape[:2]
    edited = original.copy()
    edited[y:y+h, x:x+w] = pixels
    if np.any(pixels[alpha == 0] != target.rgb[alpha == 0]):
        raise RuntimeError("Pixels outside face mask changed")
    save_checked(edited, output)
    return file


def save_checked(edited, output):
    output.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=output.parent, suffix=".webp", delete=False) as tmp:
        name = tmp.name
    try:
        Image.fromarray(edited).save(name, "WEBP", lossless=True, method=3)
        if not np.array_equal(read_photo(name), edited):
            raise RuntimeError("Encoded photo differs from the checked pixels")
        os.replace(name, output)
    finally:
        Path(name).unlink(missing_ok=True)


def align_protected_context(source, candidate, outside):
    """Use corresponding texture points, or the protected outlines of a plain product."""
    height, width = source.shape
    sift = cv2.SIFT_create(nfeatures=3000)
    target_points, target_desc = sift.detectAndCompute(source, outside)
    actor_points, actor_desc = sift.detectAndCompute(candidate, None)
    if target_desc is not None and actor_desc is not None and len(actor_desc) >= 2:
        pairs = cv2.BFMatcher().knnMatch(target_desc, actor_desc, k=2)
        matches = [m for m, n in pairs if m.distance < .76 * n.distance]
        if len(matches) >= 9:
            target = np.float32([target_points[m.queryIdx].pt for m in matches])
            actor = np.float32([actor_points[m.trainIdx].pt for m in matches])
            matrix, inliers = cv2.estimateAffinePartial2D(actor, target, method=cv2.RANSAC, ransacReprojThreshold=3.2)
            if matrix is not None and inliers.sum() >= 9:
                hull = cv2.convexHull(target[inliers.ravel() != 0])
                if cv2.contourArea(hull) >= .045 * source.size and .78 < np.linalg.norm(matrix[0, :2]) < 1.28:
                    return matrix
    # Plain baseball caps sometimes provide an outline but few repeatable
    # texture points. Check that outline on protected pixels after an ECC fit.
    identity = np.eye(2, 3, dtype=np.float32)
    try:
        score, matrix = cv2.findTransformECC(candidate, source, identity, cv2.MOTION_EUCLIDEAN,
            (cv2.TERM_CRITERIA_COUNT | cv2.TERM_CRITERIA_EPS, 100, 1e-5), outside, 5)
    except cv2.error as error:
        raise NeedsReview("Candidate framing cannot be registered") from error
    aligned = cv2.warpAffine(candidate, matrix, (width, height))
    edges = (cv2.Canny(source, 35, 100) > 0) & (outside > 0)
    mapped_edges = cv2.Canny(aligned, 35, 100)
    distance = cv2.distanceTransform(255-mapped_edges, cv2.DIST_L2, 5)
    if (score < .75 or edges.sum() < 100 or np.percentile(distance[edges], 75) > 4 or
            np.linalg.norm(matrix[:, 2]) > .10 * min(width, height)):
        raise NeedsReview("Candidate framing cannot be registered")
    return matrix


def visible_feature_flow(source, aligned, region):
    """Estimate local motion from traceable facial detail when smooth skin has ambiguous dense flow."""
    corners = cv2.goodFeaturesToTrack(source, 180, .008, 5, mask=region, blockSize=5)
    if corners is None or len(corners) < 8:
        raise NeedsReview("Visible face geometry has too few traceable features")
    settings = dict(winSize=(25,25), maxLevel=3)
    after, ok, _ = cv2.calcOpticalFlowPyrLK(source, aligned, corners, None, **settings)
    before, back_ok, _ = cv2.calcOpticalFlowPyrLK(aligned, source, after, None, **settings)
    valid = (ok * back_ok).ravel().astype(bool) & (np.linalg.norm(before-corners, axis=2).ravel() < 1.5)
    points, matched = corners[valid], after[valid]
    if len(points) < 8:
        raise NeedsReview("Visible face geometry could not be matched in both directions")
    matrix, inliers = cv2.estimateAffinePartial2D(points, matched, method=cv2.RANSAC, ransacReprojThreshold=3)
    if matrix is None or inliers.sum() < 8 or inliers.mean() < .50:
        raise NeedsReview("Visible face geometry has inconsistent feature locations")
    support = cv2.contourArea(cv2.convexHull(points[inliers.ravel()!=0]))
    scale = np.linalg.norm(matrix[0,:2])
    if support < .09 * cv2.countNonZero(region) or not .87 < scale < 1.14:
        raise NeedsReview("Visible face geometry has insufficient agreement across the face")
    yy, xx = np.indices(source.shape, dtype=np.float32)
    coords = np.dstack((xx, yy))
    flow = cv2.transform(coords, matrix) - coords
    if np.max(np.linalg.norm(flow[region!=0], axis=1)) > .065 * min(source.shape):
        raise NeedsReview("Visible face geometry differs too much from the source")
    return flow


def visible_landmark_flow(source, aligned, region):
    """Fit only feature groups that actually fall on reviewed, exposed source skin."""
    def points(rgb, mesh):
        faces = mesh.process(rgb).multi_face_landmarks or []
        if len(faces) != 1:
            raise NeedsReview("Visible face geometry could not be localized")
        return np.float32([(p.x * rgb.shape[1], p.y * rgb.shape[0]) for p in faces[0].landmark])

    with mp.solutions.face_mesh.FaceMesh(static_image_mode=True, max_num_faces=2,
                                         refine_landmarks=True, min_detection_confidence=.65) as mesh:
        target = points(source, mesh)
        actor = points(aligned, mesh)
    # Do not use hidden irises or the contour behind a hat to infer a transform.
    centers = []
    for ids in ([33,133,468], [362,263,473], [4,1,19], [61,78], [291,308],
                [13,14,17], [205,50], [425,280], [152,175]):
        src = target[ids].mean(axis=0)
        dst = actor[ids].mean(axis=0)
        x, y = np.rint(src).astype(int)
        if 0 <= y < region.shape[0] and 0 <= x < region.shape[1] and region[y, x]:
            centers.append((src, dst))
    if len(centers) < 4:
        raise NeedsReview("Visible face geometry has too few exposed landmarks")
    src, dst = (np.ascontiguousarray(values, dtype=np.float32) for values in zip(*centers))
    side = min(region.shape)
    matrix, inliers = cv2.estimateAffinePartial2D(src, dst, method=cv2.RANSAC, ransacReprojThreshold=.018*side)
    if matrix is None or inliers.mean() < .75 or not .84 < np.linalg.norm(matrix[0,:2]) < 1.18:
        raise NeedsReview("Visible face geometry differs from the source")
    error = np.linalg.norm(cv2.transform(src[None], matrix)[0] - dst, axis=1)
    if (error.max() > .035*side or abs(np.arctan2(matrix[1,0], matrix[0,0])) > np.deg2rad(10) or
            cv2.contourArea(cv2.convexHull(src[inliers.ravel()!=0])) < .085*cv2.countNonZero(region)):
        raise NeedsReview("Visible face geometry does not span corresponding facial features")
    yy, xx = np.indices(region.shape, dtype=np.float32)
    coords = np.dstack((xx, yy))
    flow = cv2.transform(coords, matrix) - coords
    if np.linalg.norm(flow[region!=0], axis=1).max() > .08*side:
        raise NeedsReview("Visible face geometry differs too much from the source")
    # A profile may retain the original nostril just outside the mask while
    # introducing another one inside it. Register the endangered feature as
    # one unit and test both its center and its outline against the boundary.
    inside = cv2.distanceTransform(np.uint8(region!=0), cv2.DIST_L2, 5)
    outside = cv2.distanceTransform(np.uint8(region==0), cv2.DIST_L2, 5)
    boundary = np.maximum(inside, outside)
    for ids in ([33,133,468], [362,263,473], [1,4,98,327], [61,291,13,17]):
        feature = target[ids]
        px, py = np.rint(feature).astype(int).T
        if min(px)<0 or max(px)>=region.shape[1] or min(py)<0 or max(py)>=region.shape[0]:
            continue
        if boundary[py,px].min() > .028*side:
            continue
        fitted = cv2.transform(feature[None], matrix)[0]
        residual = actor[ids]-fitted
        shift = np.median(residual, axis=0)
        if np.linalg.norm(shift) > .034*side or np.linalg.norm(residual-shift, axis=1).max() > .016*side:
            raise NeedsReview("Visible face geometry would duplicate a feature at the edit boundary")
        cx, cy = feature.mean(axis=0)
        radius = max(.06*side, np.ptp(feature,axis=0).max())
        weight = np.exp(-((xx-cx)**2+(yy-cy)**2)/(2*radius**2))
        flow += weight[...,None]*shift
    return flow


def visible_skin_draft(source, donor, guard, segmenter):
    """Register a source-conditioned photograph using fixed scenery around the visible face."""
    height, width = source.shape[:2]
    if guard.shape != (height, width) or not np.isin(guard, [0, 255]).all():
        raise ValueError("The reviewed binary mask must match the original frame")
    if abs((donor.shape[1] / donor.shape[0]) / (width / height) - 1) > .01:
        raise NeedsReview("Different source and candidate framing")

    scale = min(1, 720 / max(width, height))
    size = (round(width * scale), round(height * scale))
    target = cv2.resize(source, size, interpolation=cv2.INTER_AREA)
    candidate = cv2.resize(donor, size, interpolation=cv2.INTER_AREA)
    gray = cv2.cvtColor(target, cv2.COLOR_RGB2GRAY)
    candidate_gray = cv2.cvtColor(candidate, cv2.COLOR_RGB2GRAY)
    region = cv2.resize(guard, size, interpolation=cv2.INTER_NEAREST)
    editable = region != 0
    if editable.sum() < .009 * gray.size:
        raise NeedsReview("Too little visible face to transfer an identity")

    # Anchor the frame to the scene so an inferred landmark behind the brim
    # cannot move the edit relative to the product.
    protected = 255 - cv2.dilate(region, np.ones((13, 13), np.uint8))
    matrix = align_protected_context(gray, candidate_gray, protected)
    registered = cv2.warpAffine(candidate_gray, matrix, size, borderMode=cv2.BORDER_REPLICATE)
    engine = cv2.DISOpticalFlow_create(cv2.DISOPTICAL_FLOW_PRESET_MEDIUM)
    flow = engine.calc(gray, registered, None)
    reverse = engine.calc(registered, gray, None)
    yy, xx = np.indices(gray.shape, dtype=np.float32)
    reverse = cv2.remap(reverse, xx + flow[..., 0], yy + flow[..., 1], cv2.INTER_LINEAR)
    magnitude = np.linalg.norm(flow, axis=2)
    cycle = np.linalg.norm(flow + reverse, axis=2)
    if (np.percentile(magnitude[editable], 90) > .072 * min(size) or
            np.percentile(cycle[editable], 85) > .018 * min(size)):
        try:
            flow = visible_feature_flow(gray, registered, region)
        except NeedsReview:
            aligned = cv2.warpAffine(candidate, matrix, size, borderMode=cv2.BORDER_REPLICATE)
            try:
                flow = visible_landmark_flow(target, aligned, region)
            except NeedsReview:
                mirrored = visible_landmark_flow(cv2.flip(target, 1), cv2.flip(aligned, 1), cv2.flip(region, 1))
                flow = cv2.flip(mirrored, 1)
                flow[..., 0] *= -1

    # Sample the full-resolution donor once, using the verified preview alignment.
    flow = cv2.GaussianBlur(flow, (0, 0), max(1.5, .007 * min(size)))
    grid = np.dstack((xx, yy))
    mapped = cv2.transform(grid + flow, cv2.invertAffineTransform(matrix))
    displacement = cv2.resize(mapped - grid, (width, height))
    x = (np.arange(width, dtype=np.float32)[None, :] + .5) * size[0] / width - .5
    y = (np.arange(height, dtype=np.float32)[:, None] + .5) * size[1] / height - .5
    map_x = (x + displacement[..., 0] + .5) * donor.shape[1] / size[0] - .5
    map_y = (y + displacement[..., 1] + .5) * donor.shape[0] / size[1] - .5
    sample = cv2.remap(donor, map_x, map_y, cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE)

    def face_probability(rgb):
        small = cv2.resize(rgb, (384, 384), interpolation=cv2.INTER_AREA)
        result = segmenter.segment(mp.Image(image_format=mp.ImageFormat.SRGB, data=small))
        return cv2.resize(result.confidence_masks[3].numpy_view(), (width, height))

    allowed = np.uint8((guard != 0) & (face_probability(source) > .68) & (face_probability(sample) > .65))
    distance = cv2.distanceTransform(allowed, cv2.DIST_L2, 5)
    side = min(width, height)
    alpha = np.clip((distance - max(2, .003 * side)) / max(4, .018 * side), 0, 1)
    if (alpha > .9).sum() < .27 * (guard != 0).sum():
        raise NeedsReview("Insufficient overlapping visible skin")
    alpha = alpha * alpha * (3 - 2 * alpha)

    # Estimate the illumination correction only from mutually visible skin.
    diff = target.astype(np.float32) - cv2.resize(sample, size, interpolation=cv2.INTER_AREA)
    weights = cv2.resize(allowed.astype(np.float32), size, interpolation=cv2.INTER_AREA)
    sigma = max(4, .045 * min(size))
    weighted = cv2.GaussianBlur(diff * weights[..., None], (0, 0), sigma)
    normal = cv2.GaussianBlur(weights, (0, 0), sigma)
    correction = np.clip(weighted / np.maximum(normal, .01)[..., None], -28, 28)
    toned = sample.astype(np.float32) + cv2.resize(correction, (width, height)) * .85
    edited = np.rint(source + (toned - source) * alpha[..., None]).clip(0, 255).astype(np.uint8)
    if np.any(edited[guard == 0] != source[guard == 0]):
        raise RuntimeError("Pixels outside the reviewed face region changed")
    if np.abs(edited.astype(np.int16) - source)[alpha > .9].mean() < 2:
        raise NeedsReview("No meaningful visible edit")
    return edited


def prepare_visible(photo, candidate, model, output, mask_path, top_square, feature_blend=False, register_partial=False):
    if output.resolve() in {p.resolve() for p in (photo, candidate, mask_path)}:
        raise ValueError("Choose a separate draft output")
    source = read_photo(photo)
    if top_square and source.shape[0] < source.shape[1]:
        raise ValueError("Top-square framing requires a portrait")
    frame = source[:source.shape[1]] if top_square else source
    with Image.open(mask_path) as image:
        guard = np.asarray(image.convert("L"))
    with mp.tasks.vision.ImageSegmenter.create_from_options(vision_options(model)) as segmenter:
        donor = read_photo(candidate)
        if feature_blend:
            from feature_blend import feature_draft, UnreliableFit
            try:
                edited = feature_draft(frame, donor, guard, segmenter, align_protected_context, NeedsReview, register_partial)
            except UnreliableFit as error:
                raise NeedsReview(str(error)) from error
        else:
            edited = visible_skin_draft(frame, donor, guard, segmenter)
    result = source.copy()
    result[:len(frame)] = edited
    save_checked(result, output)
    return candidate


def prepare_conditioned(photo, candidate_path, model, output, mask_path, top_square):
    """Fit a portrait generated in the source pose inside a reviewed source-space boundary."""
    if output.resolve() in {p.resolve() for p in [photo, candidate_path, mask_path]}:
        raise ValueError("Choose a separate draft output")
    original = read_photo(photo)
    height, width = original.shape[:2]
    if top_square and height < width:
        raise ValueError("Top-square framing requires a portrait")
    frame = original[:width] if top_square else original
    donor = read_photo(candidate_path)
    with Image.open(mask_path) as image:
        guard = np.asarray(image.convert("L"))
    def same_aspect(image):
        return abs((image.shape[1]/image.shape[0]) / (width/frame.shape[0]) - 1) < .01
    if not same_aspect(donor) or not same_aspect(guard) or not np.isin(guard, [0, 255]).all():
        raise ValueError("Edit and binary mask must use the selected source framing")
    guard = cv2.resize(guard, (width, frame.shape[0]), interpolation=cv2.INTER_NEAREST)
    with mp.solutions.face_mesh.FaceMesh(static_image_mode=True, max_num_faces=2, refine_landmarks=True,
                                         min_detection_confidence=.65) as mesh, \
            mp.tasks.vision.ImageSegmenter.create_from_options(vision_options(model)) as segmenter:
        target = analyze(frame, mesh, segmenter)
        actor = analyze(donor, mesh, segmenter)
        x, y = target.origin
        h, w = target.skin.shape
        eyes = [(33, 133), (362, 263)]
        eye_width = np.array([np.linalg.norm(target.points[a]-target.points[b]) for a,b in eyes])
        visible = eye_width >= .45*eye_width.max()
        edited = original.copy()
        for fit in ("global", "features", "gaze", "frame"):
            try:
                edited[y:y+h, x:x+w] = conditioned_face(target, actor, guard[y:y+h, x:x+w], fit, width/donor.shape[1])
                checked = analyze(edited[:frame.shape[0]], mesh, segmenter)
                gaze = (target.appearance[-4:]-checked.appearance[-4:]).reshape(2, 2)[visible]
                pose_error = np.rad2deg(np.abs(target.pose-checked.pose)).max()
                if np.abs(gaze).max() > .16 or pose_error > 10:
                    raise NeedsReview(f"Head angle or gaze drifted (angle {pose_error:.1f} degrees, gaze {np.abs(gaze).max():.2f})")
                break
            except NeedsReview:
                if fit == "frame":
                    raise
    if np.any(edited[:frame.shape[0]][guard == 0] != frame[guard == 0]):
        raise RuntimeError("Pixels outside reviewed edit boundary changed")
    save_checked(edited, output)
    return candidate_path


def conditioned_face(target, actor, guard, fit, frame_scale):
    # A single similarity fit keeps generated features and their perspective intact.
    # The source and donor already show the same pose. Never use this for a generic portrait.
    anchors = [33, 133, 362, 263, 168, 1, 61, 291, 13, 152]
    size = np.ptp(target.points[:, 0])
    matrix, inliers = cv2.estimateAffinePartial2D(actor.points[anchors], target.points[anchors],
        method=cv2.RANSAC, ransacReprojThreshold=max(3, .045*size))
    if matrix is None or inliers.sum() < 6 or np.max(np.abs(target.pose-actor.pose)) > np.deg2rad(18):
        raise NeedsReview("No reference at a compatible angle")
    if fit == "frame":
        # A tightly registered source edit sometimes needs translation alone.
        # Keep the candidate's original optics when landmark fitting biases a profile.
        shift = np.median(target.points[anchors] - frame_scale*actor.points[anchors], axis=0)
        matrix = np.array([[frame_scale, 0, shift[0]], [0, frame_scale, shift[1]]])
        residual = cv2.transform(actor.points[anchors][None], matrix)[0]-target.points[anchors]
        if np.linalg.norm(residual,axis=1).max() > .13*size:
            raise NeedsReview("Source framing differs from candidate")
    if fit == "global":
        # A few pixels of drift at a profile can leave the source nostril or
        # far eyelid beside the new one, even when the global pose check passes.
        edge_distance = cv2.distanceTransform((guard > 0).astype(np.uint8), cv2.DIST_L2, 5)
        compare_ids = [1, 4, 98, 327, 33, 263, 468, 473, 13]
        feature_points = target.points[compare_ids]
        px, py = np.rint(feature_points).astype(int).T
        fitted = cv2.transform(actor.points[compare_ids][None], matrix)[0]
        if np.any((edge_distance[py,px] < size*.12) &
                  (np.linalg.norm(fitted-feature_points, axis=1) > size*.012)):
            raise NeedsReview("Profile features require local registration")
    h, w = target.skin.shape
    def warp(image):
        return cv2.warpAffine(image, matrix, (w, h), flags=cv2.INTER_LINEAR)
    donor, skin = warp(actor.rgb), warp(actor.skin)
    if fit in {"features", "gaze"}:
        # Translate each feature as a unit near the silhouette. Independent
        # control points inside a foreshortened nose can flatten its nostril.
        groups = [[33,133,159,145,468], [362,263,386,374,473],
                  [1,4,19,2,98,327], [61,291,13,17], [152], [70,105], [334,300]]
        gy, gx = np.mgrid[0:h:96j, 0:w:96j]
        weighted = np.zeros((96,96,2))
        total = np.full((96,96), .015)
        for group in groups:
            region = target.points[group]
            fitted = cv2.transform(actor.points[group][None], matrix)[0]
            shift = np.median(fitted-region, axis=0)
            if np.linalg.norm(shift) > size*.15:
                raise NeedsReview("Local features are too far apart to align")
            cx, cy = region.mean(axis=0)
            weight = 1/(1+((gx-cx)**2+(gy-cy)**2)/(size*.12)**2)**3
            weighted += weight[...,None]*shift
            total += weight
        field = weighted/total[...,None]
        if fit == "gaze":
            # Refine lid and iris positions around the eyes alone. Keep the
            # nose and mouth under the feature-preserving registration.
            indices = anchors + [468,473,159,145,386,374,70,300,98,327,17,234,454,10,4,2,19,164,0,14,136,365]
            controls = target.points[indices]
            residual = cv2.transform(actor.points[indices][None], matrix)[0]-controls
            borders = [[0,0],[w-1,0],[0,h-1],[w-1,h-1]]
            if np.linalg.norm(residual, axis=1).max() > size*.18:
                raise NeedsReview("Eye registration would distort the visible features")
            interpolator = RBFInterpolator(np.vstack([controls,borders])/size,
                np.vstack([residual,np.zeros((4,2))]), smoothing=.00015)
            eye_field = interpolator(np.column_stack((gx.ravel(),gy.ravel()))/size).reshape(field.shape)
            eye_regions = []
            for iris, a, b in [(468,33,133),(473,362,263)]:
                axis = target.points[b]-target.points[a]
                length = np.linalg.norm(axis)
                ux, uy = axis/max(1,length)
                dx, dy = gx-target.points[iris,0], gy-target.points[iris,1]
                radius = np.hypot((dx*ux+dy*uy)/(.98*length), (dy*ux-dx*uy)/(.60*length))
                eye_regions.append(np.clip((1-radius)/.45,0,1))
            mixing = np.maximum(*eye_regions)[...,None]
            field += mixing*(eye_field-field)
        maps = cv2.resize(field.astype(np.float32), (w,h))
        maps[...,0] += np.arange(w, dtype=np.float32)
        maps[...,1] += np.arange(h, dtype=np.float32)[:,None]
        donor = cv2.remap(donor, maps, None, cv2.INTER_LINEAR)
        skin = cv2.remap(skin, maps, None, cv2.INTER_LINEAR)
    allowed = (guard == 255) & (target.skin > .55) & (skin > .55)
    # Iris and lip pigment can score below skin even with both features fully
    # visible. Reconnect only the landmark-bounded features within reviewed skin.
    feature_mask = np.zeros((h,w), np.uint8)
    for contour in (mp.solutions.face_mesh.FACEMESH_LEFT_EYE, mp.solutions.face_mesh.FACEMESH_RIGHT_EYE,
                    mp.solutions.face_mesh.FACEMESH_LIPS):
        indices = sorted({i for edge in contour for i in edge})
        hull = cv2.convexHull(np.rint(target.points[indices]).astype(np.int32))
        cv2.fillConvexPoly(feature_mask, hull, 1)
    allowed |= (feature_mask != 0) & (guard == 255) & (target.skin > .18) & (skin > .18)
    distance = cv2.distanceTransform(allowed.astype(np.uint8), cv2.DIST_L2, 5)
    # Blend farther inward at the jaw and temples, but keep visible eyes coherent
    # even when the far eye approaches the silhouette in a three-quarter view.
    yy, xx = np.ogrid[:h, :w]
    eye_distance = np.minimum.reduce([np.hypot(xx-target.points[i, 0], yy-target.points[i, 1])
                                      for i in (468, 473, 13, 1)])
    feather = size * (.009 + .065*np.clip(eye_distance/(size*.23), 0, 1))
    alpha = np.clip((distance-1)/np.maximum(2, feather), 0, 1).astype(np.float32)
    alpha *= alpha*(3-2*alpha)
    # Only test physically visible eyes. A hidden far iris is an inferred landmark.
    widths = [np.linalg.norm(target.points[a]-target.points[b]) for a,b in [(33,133),(362,263)]]
    core = [i for i, width in zip([468,473], widths) if width >= .45*max(widths)] + [13]
    for i in core:
        px, py = np.rint(target.points[i]).astype(int)
        if alpha[py, px] < .85:
            raise NeedsReview(f"Visible eye or mouth is obscured (point {i}, mask {guard[py,px]}, "
                              f"source {target.skin[py,px]:.2f}, reference {skin[py,px]:.2f}, alpha {alpha[py,px]:.2f})")
    source_lab = cv2.cvtColor(target.rgb.astype(np.float32)/255, cv2.COLOR_RGB2Lab)
    donor_lab = cv2.cvtColor(donor.astype(np.float32)/255, cv2.COLOR_RGB2Lab)
    # Restore the source illumination without separately stretching the donor's beard texture.
    def broad(array):
        scale = min(1, 40/size)
        small = cv2.resize(array, None, fx=scale, fy=scale, interpolation=cv2.INTER_AREA)
        return cv2.resize(cv2.GaussianBlur(small, (0, 0), 3), (w, h))
    weight = allowed.astype(np.float32)
    delta = broad((source_lab-donor_lab)*weight[..., None])/np.maximum(.001, broad(weight))[..., None]
    donor_lab += np.clip(delta, [-20, -8, -8], [12, 8, 8]) * [.74, .88, .88]
    toned = cv2.cvtColor(donor_lab, cv2.COLOR_Lab2RGB)*255
    return np.rint(target.rgb + (toned-target.rgb)*alpha[..., None]).clip(0, 255).astype(np.uint8)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for arg in ("source", "references", "segmenter", "output"):
        parser.add_argument(arg, type=Path)
    parser.add_argument("--queue-entry", type=Path, help="Catalog metadata JSON to add this version to admin review")
    parser.add_argument("--edit-mask", type=Path, help="Use a pose-conditioned edit of this source with a reviewed face-only binary mask")
    parser.add_argument("--top-square", action="store_true", help="Edit and mask describe the top square of the original portrait")
    parser.add_argument("--visible-skin", action="store_true", help="Register a source-conditioned edit for a profile or an occluded face using the fixed surrounding scene")
    parser.add_argument("--feature-blend", action="store_true", help="Use matching facial patches, whole-feature protection and texture blending with a reviewed mask")
    parser.add_argument("--register-profile", action="store_true", help="Try a rigid local fit of partial nose and lip outlines in feature-blend mode")
    args = parser.parse_args()
    try:
        if args.visible_skin or args.feature_blend or args.register_profile:
            if not args.edit_mask:
                parser.error("Visible-face modes require --edit-mask")
            chosen = prepare_visible(args.source, args.references, args.segmenter, args.output,
                                     args.edit_mask, args.top_square, feature_blend=args.feature_blend or args.register_profile,
                                     register_partial=args.register_profile)
        elif args.edit_mask:
            chosen = prepare_conditioned(args.source, args.references, args.segmenter, args.output,
                                         args.edit_mask, args.top_square)
        elif args.top_square:
            parser.error("--top-square requires --edit-mask")
        else:
            chosen = prepare(args.source, args.references, args.segmenter, args.output)
        if args.queue_entry:
            subprocess.run(["node", str(Path(__file__).with_name("queue.cjs")), str(args.queue_entry),
                            str(args.output)], check=True)
        print(f"Draft ready: {args.output} (reference: {chosen.name})")
    except NeedsReview as error:
        if args.queue_entry:
            subprocess.run(["node", str(Path(__file__).with_name("queue.cjs")), str(args.queue_entry),
                            "--hold", error.admin_reason()], check=True)
        print(f"Needs individual review: {error}", file=sys.stderr)
        sys.exit(2)
