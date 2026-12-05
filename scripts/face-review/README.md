# Preparing product-photo drafts

Run the local processor with Python 3.10 and the packages in `requirements.txt`.
Download Google's [multiclass selfie segmenter](https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_multiclass_256x256/float32/1/selfie_multiclass_256x256.tflite) once. Its SHA-256 is `c6748b1253a99067ef71f7e26ca71096cd449baefa8f101900ea23016507e0e0`. MediaPipe includes the face mesh. Inference runs locally.

```sh
python scripts/face-review/prepare.py original.jpg assets/face-models/male selfie_multiclass.tflite draft.webp
```

Supply the full product photograph and the folder for the intended model. The male and female folders hold individual views of each site's model. The processor selects a compatible view, fits its face to the visible features, and transfers the original low-frequency light and color. It checks the rendered face for pose and gaze drift. The output uses the original oriented raster size and lossless WebP. Occlusion detection is an estimate. Visually compare the product, skin boundary and facial hair at full size before approval.

Add `--queue-entry metadata.json` to make the result available for approval in the local admin. Use the catalog's exact `productId`, versioned `source` URL, `group`, `subcategory`, `name` and `sku` strings for the input photograph. An existing review record can serve as metadata. When it includes an `id`, the importer checks that revision before updating it. Selecting a category in admin displays reviews prepared for that category.

A successful run creates a private draft. Exit code 2 means the source requires individual review. With a queue entry, this also records a reason in the admin. Other errors stop processing. Supply a distinct output path per source and use the process exit code to distinguish a fresh result from a file left by an earlier run.

### Retry a difficult pose or shadow

Generate a candidate from the original photo plus the site's identity sheet. Match the original head pose, gaze, expression and cast shadows. Match the stubble density to the jaw and neck. Review a binary mask on the **original** frame. White marks editable face pixels. Keep the product, straps, ears, hands and any foreground occlusions black. Use the same framing for the candidate and mask.

```sh
python scripts/face-review/prepare.py original.jpg conditioned.png selfie_multiclass.tflite retry.webp --edit-mask face.png --top-square
```

Omit `--top-square` for a full-frame edit. This path aligns a source-specific candidate to the original and checks the finished pose and visible eyes. It retries local feature alignment when a profile approaches the mask boundary, and can refine the gaze independently. The original resolution is preserved. The lossless encoding and all pixels outside the reviewed area are checked before the draft is written. Inspect the nose, far eyelid and jaw at full size before queueing.

For a single face in profile or obscured by a brim or glasses, add `--visible-skin` to the masked command. This mode registers the candidate against stationary features around the face, checks local alignment in both directions and transfers only skin visible in both photographs. Supply a full-resolution binary mask of the exposed face in the chosen frame. Inspect where the mask meets the brim, cords, glasses and ear before queueing. A rear view or a group photograph needs separate review when there is no clear target.

Use `--feature-blend` with the same source-conditioned image and reviewed mask to retry a doubled profile feature or a visible shadow or stubble transition. This mode matches facial patches in both directions. If the eyes are hidden, it also supports fitting the exposed jaw outline and checking the positions of internal lines. It retains an entire source feature when landmarks show that a mask cuts through the nose or lips. The `lateral_skin_mask` helper can propose a wider mask near the mouth. Inspect that proposal against the original before using it as `--edit-mask`.

For a profile with a visible nostril or lip at the boundary, `--register-profile` also tries to align that whole feature as one piece. Compare the finished eye, lips and profile silhouette at native resolution before queueing.

For a production release, upload each new review revision with `node --env-file=.env.local scripts/face-review/upload.cjs REVISION_ID` before deploying the manifest. The private Supabase bucket `ahim-face-reviews` stores the original resolution and both thumbnails. The production image routes check the shop's saved approval before streaming to a visitor.
