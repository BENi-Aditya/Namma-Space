# Powai on Windows

**Namma Space**  /  Terra Space viewer  /  Lift lobby + Hall & corridors

> **Want to explore immediately?** Right-click the ZIP in File Explorer, choose **Extract All…** and open [Powai-Walkthrough.html](Powai-Walkthrough.html) in Microsoft Edge or Google Chrome. Both models are inside that file. You can go offline.

## 01  •  Take a first walk

1. Wait for the **Lift lobby** to appear. Drag the scene to turn towards the lifts.
2. Open **Locations** and choose **COWRKS** to jump to the sign.
3. Open the **Powai** space menu and select **Hall & corridors**.
4. Choose **Locations → Main hall**, then **South corridor**. Select **Juspay** for the office entrance.

The two spaces share a file. Use the space menu to cross between them in this viewer. Each space has its own locations.

## 02  •  Import a PLY yourself

1. From the extracted folder, right-click [Terra-Space.html](Terra-Space.html) and choose **Open with → Microsoft Edge** or **Google Chrome**.
2. Click **Import models** or **Choose PLY file**.
3. Select [Powai.ply](Powai.ply) and click **Open**. The space menu should now list both models.
4. To open just one area, click **Import models** again and choose one of the individual exports below. Importing replaces the current view. Reopen the combined file to get both areas back.

| File | What opens | Use it when |
|---|---|---|
| [Powai.ply](Powai.ply) | Both spaces | You want one model file for the whole tour |
| [Powai-Lifts.ply](Powai-Lifts.ply) | Lift lobby, lift doors, COWRKS and booths | You want to inspect the lobby |
| [Powai-Corridors.ply](Powai-Corridors.ply) | Main hall, Iris, Juspay and south corridor | You want to inspect the office approach |

**Keep the original exports.** Each PLY contains a mesh plus a Terra Space section with textured geometry, lighting data and viewer settings. A generic PLY app may show flat colours. Re-exporting from another app can strip this section. Use the included viewer to see the intended materials.

## 03  •  Controls

Click inside the scene after using a menu so the keyboard controls the camera.

| Action | Mouse or keyboard |
|---|---|
| Look around | Hold the left mouse button and drag |
| Walk | Click the floor or use **W** forward, **S** back, **A** left, **D** right |
| Move faster | Hold **Shift** while moving |
| Switch between walking and orbit inspection | **O** |
| Return to the starting view | **R** |
| Full screen | **F** |
| Show model details | **I** |

## 04  •  Optional Windows studio

The two HTML files are for viewing. For the floor plan, overview, POIs, Model Editor and Super Editor, use the full project. The ZIP alone is enough for sections 01 to 03.

1. Install Git and Python 3.11 or newer if needed. Open **Command Prompt** in a folder with room for the full repository.
2. Run these commands once. If you already have this branch, run only the last command from the repository root.

```bat
git clone --depth 1 --branch feature/powai-navigation https://github.com/BENi-Aditya/Namma-Space.git
cd Namma-Space
python scripts\admin_server.py --port 8080 --no-browser
```

3. Keep that window open. Go to [Models](http://127.0.0.1:8080/models.html). Both Powai cards are already registered. **Import models** opens the portable viewer for a local PLY.
4. Choose [Lift lobby](http://127.0.0.1:8080/viewer.html?model=powai-lifts) or [Hall & corridors](http://127.0.0.1:8080/viewer.html?model=powai-corridors). Use the cube for overview and the eye for walking.
5. For edits, use **Model Editor** on a model card. In [Super Editor](http://127.0.0.1:8080/super-editor.html), add the Powai spaces from the library. Studio edits are separate from the original portable exports.
6. Stop the server with **Ctrl+C**. If Windows recognises only the Python launcher, replace `python` with `py -3`. If port 8080 is busy, use `--port 8081` and change the port in the links.

## 05  •  Quick fixes

| Symptom | What to do |
|---|---|
| WhatsApp shows a preview or the browser shows code | Save the ZIP first. Extract it in File Explorer, then open the HTML in Edge or Chrome. |
| The model is missing textures | Open the supplied HTML viewer and import the original PLY. Avoid Windows' default 3D app. |
| Only one space appears | Import **Powai.ply**, then switch areas using the Powai menu. |
| A file is incomplete or the version is rejected | Download the ZIP again. Use the viewer and PLY from the same folder. |
| The screen stays black | Enable graphics acceleration in your browser, restart it and close other 3D tabs. Try the smaller lift export first. |
| No editor appears | Open the full local studio in section 04. The offline tour is view-only. |

**Sharing tip**  •  Send the ZIP as a WhatsApp document. For a single-file tour, send **Powai-Walkthrough.html**. If the recipient already has the matching viewer, **Powai.ply** contains both spaces.

Dimensions are estimated from footage. The Windows tour uses a virtual camera. Live AR needs a supported iPhone and on-site calibration.


## Behind the scenes

[How we UV-mapped Powai](UV-MAPPING.md) explains how we turned phone footage into surface textures. In the Windows folder, open **UV-MAPPING.html** for the browser edition.
