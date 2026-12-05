"""Conservative registration and blending for source-conditioned product photographs."""

import cv2
import mediapipe as mp
import numpy as np
from scipy.optimize import minimize


class UnreliableFit(ValueError):
    pass


def lateral_skin_mask(source, guard, segmenter):
    """Propose an extension across the cheek to the complete mouth. Review before use."""
    h, w = guard.shape
    if source.shape[:2] != (h,w) or not np.any(guard):
        raise ValueError("Expected a nonempty source-space face mask")
    tile = cv2.resize(source, (384,384), interpolation=cv2.INTER_AREA)
    result = segmenter.segment(mp.Image(image_format=mp.ImageFormat.SRGB, data=tile))
    confidence = cv2.resize(result.confidence_masks[3].numpy_view(), (w,h))
    skin = cv2.distanceTransform(np.uint8(confidence > .77), cv2.DIST_L2, 5)
    x, y, width, height = cv2.boundingRect(guard)
    # Limit new pixels to the nose and mouth, including for a turned head.
    # A skin prediction alone also includes ears and skin beyond chin straps.
    face = cv2.resize(source, (512,512), interpolation=cv2.INTER_AREA)
    mouth = None
    with mp.solutions.face_mesh.FaceMesh(static_image_mode=True, max_num_faces=2,
                                         refine_landmarks=True, min_detection_confidence=.60) as mesh:
        for flip in (False, True):
            faces = mesh.process(cv2.flip(face,1) if flip else face).multi_face_landmarks or []
            if len(faces) == 1:
                point = faces[0].landmark[13]
                mouth = ((1-point.x if flip else point.x)*w, point.y*h)
                break
    if mouth is None:
        with mp.solutions.face_detection.FaceDetection(model_selection=1,min_detection_confidence=.55) as det:
            faces = det.process(face).detections or []
            if len(faces)==1:
                point = faces[0].location_data.relative_keypoints[3]
                mouth = (point.x*w,point.y*h)
    if mouth is None:
        return guard.copy()
    radius = max(3, round(.22*width))
    neighborhood = cv2.dilate(guard, np.ones((1,2*radius+1),np.uint8)) != 0
    yy, xx = np.ogrid[:h, :w]
    neighborhood &= (((xx-mouth[0])/(width*.40))**2
                     + ((yy-mouth[1]+.095*height)/(.35*height))**2 < 1)
    neighborhood[:y+round(.11*height)] = False
    neighborhood[y+round(.94*height):] = False
    candidate = neighborhood & (skin > max(3,.014*width))
    # Only grow through connected skin. A second island beyond a chin strap
    # or the ear on the far side of a cord is outside the proposal.
    _, labels = cv2.connectedComponents(np.uint8(candidate))
    connected = np.unique(labels[(guard!=0) & candidate])
    return np.uint8((guard != 0) | (candidate & np.isin(labels, connected))) * 255


def outline_translation(target, donor, protected):
    """For textureless products, validate translation against protected edges in both directions."""
    target_edges = cv2.Canny(target, 30, 90)
    donor_edges = cv2.Canny(donor, 30, 90)
    height, width = target.shape
    shift, _ = cv2.phaseCorrelate(np.float32(donor_edges * (protected != 0)),
                                  np.float32(target_edges * (protected != 0)))
    for dx, dy in ((0, 0), shift):
        if np.hypot(dx, dy) > .07 * min(height, width):
            continue
        matrix = np.float32([[1, 0, dx], [0, 1, dy]])
        aligned = cv2.warpAffine(donor_edges, matrix, (width, height))
        a = (target_edges > 0) & (protected > 0)
        b = (aligned > 0) & (protected > 0)
        if min(a.sum(), b.sum()) < 100:
            continue
        def edge_error(pixels, reference):
            distance = cv2.distanceTransform(np.uint8(~reference), cv2.DIST_L2, 5)
            return np.percentile(distance[pixels], 80)
        if max(edge_error(a, b), edge_error(b, a)) <= max(3, .007 * min(height, width)):
            return matrix
    # White caps against a plain backdrop can move a few percent in scale.
    # Fit a similarity to distributed contours and check both edge sets.
    a = (target_edges > 0) & (protected > 0)
    b = (donor_edges > 0) & (protected > 0)
    if min(a.sum(), b.sum()) < 130:
        raise UnreliableFit("Insufficient protected outlines")
    def samples(mask):
        y, x = np.nonzero(mask)
        step = max(1, len(x)//1200)
        return np.column_stack((x[::step], y[::step])).astype(np.float32)
    pa, pb = samples(a), samples(b)
    da = cv2.distanceTransform(np.uint8(~a), cv2.DIST_L2, 5)
    db = cv2.distanceTransform(np.uint8(~b), cv2.DIST_L2, 5)
    def transform(params):
        dx, dy, angle, scale = params
        matrix = cv2.getRotationMatrix2D((width/2,height/2), angle, scale)
        matrix[:,2] += [dx,dy]
        return matrix
    def distances(points, matrix, field):
        mapped = cv2.transform(points[None], matrix)[0]
        return cv2.remap(field, mapped[:,0:1], mapped[:,1:2], cv2.INTER_LINEAR,
                         borderMode=cv2.BORDER_CONSTANT, borderValue=20).ravel()
    def errors(params):
        matrix = transform(params)
        return (distances(pb,matrix,da), distances(pa,cv2.invertAffineTransform(matrix),db))
    def cost(params):
        return sum(np.minimum(err,10).mean() for err in errors(params))
    span = .09*min(height,width)
    fit = minimize(cost, (0,0,0,1), method="Powell",
                   bounds=((-span,span),(-span,span),(-6,6),(.88,1.14)), options={"maxiter":35})
    if max(np.percentile(err,75) for err in errors(fit.x)) > max(3,.007*min(width,height)):
        raise UnreliableFit("Protected outlines do not agree")
    return transform(fit.x)


def corresponding_patches(target, donor, region):
    """Find distinctive, mutually matching patches on the exposed face."""
    side = min(target.shape)
    radius = max(7, round(side * .023))
    search = max(11, round(side * .061))
    def normalized(gray):
        gray = gray.astype(np.float32)
        return gray - cv2.GaussianBlur(gray, (0, 0), radius * .55)
    a, b = normalized(target), normalized(donor)
    points = cv2.goodFeaturesToTrack(target, 160, .006, max(4, radius // 2), mask=region)
    if points is None:
        raise UnreliableFit("No visible feature patches")

    def locate(src, dst, x, y):
        margin = radius + search
        if min(x, y, src.shape[1]-1-x, src.shape[0]-1-y) < margin:
            return None
        patch = src[y-radius:y+radius+1, x-radius:x+radius+1]
        window = dst[y-margin:y+margin+1, x-margin:x+margin+1]
        scores = cv2.matchTemplate(window, patch, cv2.TM_CCOEFF_NORMED)
        _, best, _, (px, py) = cv2.minMaxLoc(scores)
        scores[max(0, py-4):py+5, max(0, px-4):px+5] = -1
        if best < .59 or best < scores.max() + .045:
            return None
        return (x + px - search, y + py - search)

    source, candidate = [], []
    for x, y in np.rint(points[:, 0]).astype(int):
        found = locate(a, b, x, y)
        if found is None:
            continue
        back = locate(b, a, *found)
        if back is not None and np.hypot(back[0]-x, back[1]-y) <= 2.5:
            source.append((x, y))
            candidate.append(found)
    if len(source) < 5:
        raise UnreliableFit("Too few matching facial patches")
    source, candidate = np.float32(source), np.float32(candidate)
    matrix, mask = cv2.estimateAffinePartial2D(source, candidate, method=cv2.RANSAC,
                                               ransacReprojThreshold=max(3.5, .011 * side))
    if matrix is None or mask.sum() < 5 or mask.mean() < .48:
        raise UnreliableFit("Facial patches disagree about pose")
    source, candidate = source[mask.ravel()!=0], candidate[mask.ravel()!=0]
    if (cv2.contourArea(cv2.convexHull(source)) < .065 * cv2.countNonZero(region)
            or not .85 < np.linalg.norm(matrix[0, :2]) < 1.18
            or abs(np.arctan2(matrix[1,0], matrix[0,0])) > np.deg2rad(10)):
        raise UnreliableFit("Facial patches do not span the visible features")
    return matrix


def silhouette_registration(target, donor, region, segmenter):
    """Use the exposed jaw silhouette and internal dark features when a brim hides the eyes."""
    h, w = region.shape
    _, _, face_width, face_height = cv2.boundingRect(region)
    radius = max(5, round(.13*face_width))
    support = cv2.dilate(region, cv2.getStructuringElement(cv2.MORPH_ELLIPSE,(2*radius+1,2*radius+1)))
    def probability(rgb):
        tile = cv2.resize(rgb,(384,384),interpolation=cv2.INTER_AREA)
        result = segmenter.segment(mp.Image(image_format=mp.ImageFormat.SRGB,data=tile))
        return cv2.resize(result.confidence_masks[3].numpy_view(),(w,h))
    a, b = probability(target), probability(donor)
    try:
        _, matrix = cv2.findTransformECC(a, b, np.eye(2,3,dtype=np.float32), cv2.MOTION_AFFINE,
            (cv2.TERM_CRITERIA_COUNT | cv2.TERM_CRITERIA_EPS, 100, 1e-5), support, 5)
    except cv2.error as error:
        raise UnreliableFit("Visible skin silhouettes could not be aligned") from error
    scales = np.linalg.svd(matrix[:,:2], compute_uv=False)
    if scales.min() < .84 or scales.max() > 1.18 or np.linalg.det(matrix[:,:2]) < 0:
        raise UnreliableFit("Visible skin silhouettes require excessive deformation")
    def warp(im):
        return cv2.warpAffine(im,matrix,(w,h),flags=cv2.INTER_LINEAR|cv2.WARP_INVERSE_MAP)
    original_skin = (a>.72) & (support!=0)
    mapped_skin = (warp(b)>.72) & (support!=0)
    overlap = original_skin & mapped_skin
    if overlap.sum()/max(1,(original_skin|mapped_skin).sum()) < .83:
        raise UnreliableFit("Exposed skin boundaries do not agree")
    # Independently verify internal lines (nostril, lip opening, eyelid) after
    # the silhouette fit. A matching brim alone says nothing about the mouth.
    core = (region!=0) & (cv2.distanceTransform(np.uint8(overlap),cv2.DIST_L2,5)>max(3,.027*face_width))
    if core.sum() < 100:
        raise UnreliableFit("Insufficient exposed skin for an internal check")
    diameter = max(5,round(.055*face_width)) | 1
    kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE,(diameter,diameter))
    def dark_lines(rgb):
        gray = cv2.cvtColor(rgb,cv2.COLOR_RGB2GRAY)
        detail = cv2.morphologyEx(cv2.GaussianBlur(gray,(3,3),0),cv2.MORPH_BLACKHAT,kernel)
        return core & (detail >= max(5,np.percentile(detail[core],94)))
    original_lines = dark_lines(target)
    candidate_lines = dark_lines(warp(donor))
    for points, reference in ((original_lines,candidate_lines),(candidate_lines,original_lines)):
        yy, xx = np.nonzero(points)
        if len(xx)<16 or np.ptp(xx)<.17*face_width or np.ptp(yy)<.08*face_height:
            raise UnreliableFit("Facial detail is too localized for verification")
        distances = cv2.distanceTransform(np.uint8(~reference),cv2.DIST_L2,5)
        if np.percentile(distances[points],80)>max(3,.040*face_width):
            raise UnreliableFit("Nose or mouth has moved within the visible silhouette")
    return matrix


def face_points(image):
    h, w = image.shape[:2]
    with mp.solutions.face_mesh.FaceMesh(static_image_mode=True, max_num_faces=2,
                                         refine_landmarks=True, min_detection_confidence=.6) as mesh:
        for mirrored in (False, True):
            faces = mesh.process(cv2.flip(image, 1) if mirrored else image).multi_face_landmarks or []
            if len(faces) == 1:
                points = np.float32([(p.x*w, p.y*h) for p in faces[0].landmark])
                if mirrored:
                    points[:, 0] = w-1-points[:, 0]
                return points, mirrored
    return None, False


def protect_partial_features(image, guard, sample=None):
    """Keep a whole source feature if the reviewed boundary cuts through its anatomy."""
    h, w = guard.shape
    points, mirrored = face_points(image)
    if points is None:
        return guard, sample
    other, other_mirrored = (None, False) if sample is None else face_points(cv2.resize(sample,(w,h)))
    if mirrored != other_mirrored:
        other = None
    size = max(np.ptp(points, axis=0))
    groups = [[1, 2, 4, 19, 94, 97, 98, 326, 327],
              sorted({i for edge in mp.solutions.face_mesh.FACEMESH_LIPS for i in edge})]
    safe = guard.copy()
    yy, xx = np.indices((h,w),dtype=np.float32)
    coords = np.dstack((xx,yy))
    field = np.zeros_like(coords)
    sampled = None if sample is None else cv2.resize(sample,(w,h),interpolation=cv2.INTER_AREA)
    for group in groups:
        hull = np.zeros_like(guard)
        cv2.fillConvexPoly(hull, cv2.convexHull(np.rint(points[group]).astype(np.int32)), 255)
        feature = hull != 0
        if not feature.any() or not .015 < np.mean(guard[feature] != 0) < .99:
            continue
        if other is not None and np.mean(guard[feature] != 0) > .48:
            # Translate/rotate the entire lip or nose coherently. Retain the
            # source feature whenever matching its outline would require stretch.
            src, dst = points[group], other[group]
            matrix, valid = cv2.estimateAffinePartial2D(src,dst,method=cv2.RANSAC,ransacReprojThreshold=.018*size)
            if matrix is not None and valid.mean()>.78 and .85<np.linalg.norm(matrix[0,:2])<1.18:
                fitted = cv2.transform(src[None],matrix)[0]
                if (np.linalg.norm(dst-fitted,axis=1).max()<.027*size
                        and np.linalg.norm(dst-src,axis=1).max()<.11*size):
                    dist = cv2.distanceTransform(np.uint8(~feature),cv2.DIST_L2,5)
                    blend = np.clip(1-dist/max(4,.07*size),0,1)
                    blend *= blend*(3-2*blend)
                    field += (cv2.transform(coords,matrix)-coords)*blend[...,None]
                    continue
        # An oblique donor can evade landmark detection although the nostril
        # or mouth is clear. Fit the entire dark outline with one translation;
        # distinct and reversible matches prevent two neighboring nostrils.
        if sampled is not None and np.mean(guard[feature] != 0) > .50:
            x, y, bw, bh = cv2.boundingRect(hull)
            pad = max(3, round(.025*size))
            radius = max(5, round(.075*size))
            x -= pad
            y -= pad
            bw += 2*pad
            bh += 2*pad
            def match(source, destination, px, py):
                if min(px-radius,py-radius,w-px-bw-radius,h-py-bh-radius)<0:
                    return None
                tile = source[py:py+bh,px:px+bw]
                search = destination[py-radius:py+bh+radius,px-radius:px+bw+radius]
                scores = cv2.matchTemplate(search,tile,cv2.TM_CCOEFF_NORMED)
                _, best, _, (ix,iy) = cv2.minMaxLoc(scores)
                scores[max(0,iy-3):iy+4,max(0,ix-3):ix+4] = -1
                if best < .64 or best-scores.max() < .045:
                    return None
                return np.float32([ix-radius,iy-radius])
            def band(rgb):
                gray = cv2.cvtColor(rgb,cv2.COLOR_RGB2GRAY).astype(np.float32)
                return gray-cv2.GaussianBlur(gray,(0,0),max(2,.022*size))
            a,b = band(image),band(sampled)
            offset = match(a,b,x,y)
            if offset is not None:
                dx,dy = offset.astype(int)
                back = match(b,a,x+dx,y+dy)
                if back is not None and np.linalg.norm(offset+back)<=2:
                    dist = cv2.distanceTransform(np.uint8(~feature),cv2.DIST_L2,5)
                    blend = np.clip(1-dist/max(4,.075*size),0,1)
                    blend *= blend*(3-2*blend)
                    field += offset*blend[...,None]
                    continue
        radius = max(3, round(.045 * size))
        kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (2*radius+1, 2*radius+1))
        safe[cv2.dilate(hull, kernel) != 0] = 0
    if sample is not None and field.any():
        sh, sw = sample.shape[:2]
        offsets = cv2.resize(field,(sw,sh))
        map_x = np.arange(sw,dtype=np.float32)[None,:] + offsets[...,0]*sw/w
        map_y = np.arange(sh,dtype=np.float32)[:,None] + offsets[...,1]*sh/h
        sample = cv2.remap(sample,map_x,map_y,cv2.INTER_LINEAR,borderMode=cv2.BORDER_REPLICATE)
    return safe, sample


def feature_draft(source, donor, guard, segmenter, align_context, fit_error, register_partial=False):
    h, w = source.shape[:2]
    if guard.shape != (h, w) or not np.isin(guard, [0, 255]).all():
        raise ValueError("The reviewed binary mask must match the source")
    if abs((donor.shape[1]/donor.shape[0])/(w/h)-1) > .01:
        raise UnreliableFit("Framing differs from the source")
    scale = min(1, 640/max(h,w))
    size = (round(w*scale), round(h*scale))
    target = cv2.resize(source, size, interpolation=cv2.INTER_AREA)
    actor = cv2.resize(donor, size, interpolation=cv2.INTER_AREA)
    region = cv2.resize(guard, size, interpolation=cv2.INTER_NEAREST)
    if np.count_nonzero(region) < .009 * region.size:
        raise UnreliableFit("Too little exposed face")
    gray = cv2.cvtColor(target, cv2.COLOR_RGB2GRAY)
    actor_gray = cv2.cvtColor(actor, cv2.COLOR_RGB2GRAY)
    outside = 255 - cv2.dilate(region, np.ones((15,15), np.uint8))
    try:
        scene = align_context(gray, actor_gray, outside)
    except fit_error:
        try:
            scene = outline_translation(gray, actor_gray, outside)
        except UnreliableFit:
            # Ignore neck and jacket motion when the hat has enough of its own
            # outline to determine the camera registration.
            _, top, _, height = cv2.boundingRect(region)
            upper = outside.copy()
            upper[top+round(.12*height):] = 0
            scene = outline_translation(gray, actor_gray, upper)
    aligned = cv2.warpAffine(actor_gray, scene, size, borderMode=cv2.BORDER_REPLICATE)
    try:
        face = corresponding_patches(gray, aligned, region)
    except UnreliableFit:
        aligned_rgb = cv2.warpAffine(actor, scene, size, borderMode=cv2.BORDER_REPLICATE)
        face = silhouette_registration(target, aligned_rgb, region, segmenter)
    target_to_donor = cv2.invertAffineTransform(scene) @ np.vstack((face, [0,0,1]))
    # OpenCV resize maps pixel centers, including half-pixel offsets.
    def resize_matrix(sx, sy):
        return np.array([[sx,0,(sx-1)/2], [0,sy,(sy-1)/2], [0,0,1]])
    forward = (resize_matrix(donor.shape[1]/size[0], donor.shape[0]/size[1])
               @ np.vstack((target_to_donor,[0,0,1])) @ resize_matrix(size[0]/w, size[1]/h))
    sample = cv2.warpAffine(donor, forward[:2], (w,h), flags=cv2.INTER_LINEAR | cv2.WARP_INVERSE_MAP,
                            borderMode=cv2.BORDER_REPLICATE)
    safe, adjusted = protect_partial_features(target, region, sample if register_partial else None)
    if adjusted is not None:
        sample = adjusted
    safe = (guard != 0) & (cv2.resize(safe, (w,h), interpolation=cv2.INTER_NEAREST) != 0)
    def skin(rgb):
        tile = cv2.resize(rgb, (384,384), interpolation=cv2.INTER_AREA)
        result = segmenter.segment(mp.Image(image_format=mp.ImageFormat.SRGB, data=tile))
        return cv2.resize(result.confidence_masks[3].numpy_view(), (w,h))
    safe &= (skin(source) > .68) & (skin(sample) > .65)
    distance = cv2.distanceTransform(safe.astype(np.uint8), cv2.DIST_L2, 5)
    short = min(w,h)
    weight = np.clip((distance-max(2,.004*short))/max(5,.034*short), 0, 1)
    weight *= weight * (3-2*weight)
    if (weight > .88).sum() < .14*np.count_nonzero(guard):
        raise UnreliableFit("Too little interior skin after protecting partial features")
    # Separate illumination and fine texture. At the transition, the original
    # stubble and the brim's cast shadow take precedence over donor texture.
    delta = sample.astype(np.float32)-source.astype(np.float32)
    small = cv2.resize(delta, size, interpolation=cv2.INTER_AREA)
    support = cv2.resize(safe.astype(np.float32), size, interpolation=cv2.INTER_AREA)
    def weighted_blur(sigma):
        mass = cv2.GaussianBlur(support, (0,0), sigma)
        values = cv2.GaussianBlur(small * support[...,None], (0,0), sigma)
        return cv2.resize(values/np.maximum(.01,mass)[...,None], (w,h))
    coarse = weighted_blur(.044*min(size))
    medium = weighted_blur(max(1.2,.004*min(size)))
    detail = delta - medium
    def texture_energy(rgb):
        gray = cv2.cvtColor(rgb,cv2.COLOR_RGB2GRAY).astype(np.float32)
        residual = np.abs(gray-cv2.GaussianBlur(gray,(0,0),max(1,.0045*min(size))))
        return cv2.GaussianBlur(residual,(0,0),max(3,.018*min(size)))
    original_texture = texture_energy(target)
    donor_texture = texture_energy(cv2.resize(sample,size,interpolation=cv2.INTER_AREA))
    # Borrow the original skin detail where a denser donor beard would end at
    # the mask edge. Compare texture at the same optical scale in both photos.
    relative_texture = (original_texture+.7)/(donor_texture+.7)
    hair_match = np.clip((relative_texture-.38)/.5,0,1)
    hair_match = cv2.resize(hair_match*hair_match*(3-2*hair_match),(w,h))
    # In the core, take texture from one exposure. Averaging eyelashes or
    # stubble from two exposures leaves doubled hairs even with a good fit.
    illumination = np.clip(coarse, -18, 18) * .91
    adjustment = ((medium - illumination) * (.45+.55*hair_match[..., None])
                  + detail * (weight*hair_match)[..., None])
    result = np.rint(source + adjustment * weight[...,None]).clip(0,255).astype(np.uint8)
    if np.any(result[~safe] != source[~safe]):
        raise RuntimeError("Protected pixels changed")
    if np.abs(result.astype(np.int16)-source)[weight>.88].mean() < 3:
        raise UnreliableFit("Insufficient visible identity change")
    return result
