# Training your own model

Goal: replace the placeholder model with one trained on real phone-on-the-floor
footage. It learns two things: `ball` (class 0) and `hoop` (class 1).

```bash
pip install -r requirements.txt
```

All scripts are run from this `training/` folder and have sensible defaults;
add `--help` to any of them to see the options.

```
data/raw/        your videos + the .json label files the app saves     (you put these here)
data/frames/     still frames pulled from the videos                   (step 1)
data/prelabels/  first-guess boxes                                     (step 2)
data/labelled/   your corrected labels: images/ and labels/            (you, in a labelling tool)
data/dataset/    train / val / test split + hoop crops                 (step 3)
runs/            training results                                      (step 4)
```

## 0. Collect footage

Record with the website so every video comes with a label file:

1. Record a session (or film with the normal camera app and upload it).
2. On the summary screen, watch it back and **fix the count**: remove false
   makes with the cross, and use "Add a make at this point in the video" for
   ones it missed.
3. Tap **Save for training**. Copy the video and the `.json` with the same name
   into `data/raw/`.

What makes good data:

- **Variety beats volume.** Ten 3-minute sessions on different courts are worth
  more than one 30-minute session. Vary the court, backboard, net (and no net),
  ball colour, time of day, indoor/outdoor, and which side the phone is on.
- **Use the setup the app asks for**: phone on the floor, landscape, 3 to 6 m
  from the hoop, whole rim and net visible with space above the rim.
- **Include misses.** Airballs, rim-outs and balls passing in front of or behind
  the hoop are what teach the system not to over-count.
- A first useful model needs roughly 500 to 1,000 labelled frames from at least
  5 different sessions. Keep going from there.

## 1. Extract frames

```bash
python 01_extract_frames.py
```

One frame every half second, plus ten per second around every make in the label
file (the moments the ball is at the hoop matter most).

## 2. Pre-label

```bash
python 02_prelabel.py
```

Writes first-guess boxes so you correct rather than draw from scratch. The hoop
box is copied from the label file onto every frame (the camera does not move).
The ball is guessed by YOLOE-26 from a text prompt. From your second round on,
use your own model for much better guesses:

```bash
python 02_prelabel.py --model runs/baller/weights/best.pt
```

## 2b. Fix the labels (the manual part)

Import `data/prelabels/images` and `data/prelabels/labels` (YOLO format, class
names in `classes.txt`) into a labelling tool: Roboflow, CVAT and Label Studio
all work. Correct every image, then export in **YOLO format** to:

```
data/labelled/images/*.jpg
data/labelled/labels/*.txt
```

Keep the file names unchanged (the part before `__f` identifies the video and
is used to split the data properly).

Labelling rules, which matter more than anything else here:

- **ball**: a tight box around the whole ball, in every frame where you can see
  it, including when it is blurred or partly hidden by the net or rim. If you
  truly cannot tell where it is, leave it unlabelled.
- **hoop**: one box around the **rim and net together**. The top edge must sit
  on the rim. Do not include the backboard.
- Label only the ball in play. Leave other round things (heads, lights) alone;
  frames with no ball at all are useful too.

## 3. Build the dataset

```bash
python 03_build_dataset.py
```

Splits by video (so the test score is honest) and adds a crop around the hoop
for every frame. The website only shows the model that crop while counting, so
this trains the ball at the size it will really appear.

## 4. Train

On a computer with an NVIDIA GPU:

```bash
python 04_train.py
```

Without one, use the free GPU on Google Colab: open `train_colab.ipynb` there
and follow its instructions.

At the end it prints mAP50, recall and precision for ball and hoop on the test
videos. Ball **recall** is the number to watch: a missed ball near the rim is a
missed make.

## 5. Export to the website

```bash
python 05_export.py
```

Writes `web/public/models/model.onnx` and `model.json`. Reload the website: the
model line on the home screen shows the new version, and the hoop is now found
automatically. A copy of every export is kept in `exports/` for rolling back.

## 6. Measure the make counter itself

Box accuracy is not the product; the count is. This step replays whole videos
through the same rule the website uses and compares against your checked makes:

```bash
python 06_dump_detections.py
```

```bash
cd ../web
```

```bash
npm run eval-shots -- ../training/data/eval
```

You get, per video: real makes, counted, correct, false makes, missed. Add
`--grid` to search for better rule settings; it prints values to paste into
`web/src/engine/config.json`. Tune on some videos and confirm on others.

Only videos whose label file has `"reviewed": true` (set when you fix the count
in the app) are scored.

## Then repeat

Deploy, record more, and feed the sessions where the count was wrong back into
`data/raw/`. Those are exactly the cases the model has not seen yet.
