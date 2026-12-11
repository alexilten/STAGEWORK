# STAGECRAFT — Projects and model import

**Presets** are generic starting points. **Projects** (the pill beside Presets in the toolbar) are specific
shows rebuilt natively in STAGECRAFT, so every element stays editable: deck, LED, scenic, rigging, lighting,
seats, cameras and their POV shots. The source model rides along as a see-through **underlay** to check the
native layout against.

The Projects menu holds:

- the **library** (`src/core/projects.ts`, thumbnails in `public/projects/`, underlays in `public/references/`)
- projects **saved in this browser** (IndexedDB), with *Save current design as a project* / *Save changes*
- **+ Import a 3D model**: a Rhino, glTF, OBJ, FBX or STL file becomes the underlay of a new project

## Underlay

`project.underlay = { name, url, opacity, offset?, rotationDeg? }` — a `.glb` in metres, Y-up, on the project
origin (floor, stage centreline, main-deck downstage edge). Display only: it is not in the scene graph, so it
never reaches an export, the BOM or a warning. Show or hide it in **Layers**; set opacity, move it
(X / Y / Z) and turn it under **Underlay** in the right panel. `url` is a path under the app (library projects),
an http(s) URL, or `model:<id>` for a model imported into this browser. A saved `.stagecraft.json` keeps a
`model:` reference, but the model itself stays in the browser that imported it.

## Importing a model

Every format is normalised to one `.glb` (metres, Y-up), stored in this browser and loaded as the underlay.

| | Units | Up |
|---|---|---|
| `.3dm` | from the file | Z |
| `.glb` / `.gltf` | metres | Y |
| `.fbx` | centimetres | Y |
| `.obj` | metres, or guessed from its size | the flatter of Y / Z |
| `.stl` | millimetres, or guessed from its size | the flatter of Y / Z |

All of these can be overridden in the import panel. Position: *Centre it on the stage* (default: centred in
plan, lowest point on the floor) or *Keep the file's origin*. Rhino: only visible objects on visible layers,
block instances expanded, Breps and extrusions from their saved render meshes (a file saved with *Save small*
has none: shade it in Rhino and save again). A `.gltf` must be self-contained (embedded buffers).

### Big CAD files

A browser struggles past a few hundred MB. Slim the model first:

```bash
pip install rhino3dm numpy pyfqmr trimesh
python3 scripts/slim_3dm.py big.3dm --out big_slim.3dm --glb big_underlay.glb --origin <centreline x> <downstage edge y> --box <seat layer>
```

It keeps visible objects only, drops fittings under ~10 cm, turns repeated meshes (seats, fixtures,
cameras) into blocks, decimates dense meshes and collapses layers to two levels. `--origin` (file units)
puts the `.glb` on the STAGECRAFT origin, so it can be imported with *Keep the file's origin*.

## SAP Sapphire 2026 (`sap-2026`)

Orlando keynote theatre, May 2026. Source: the Rhino model `26-0130_SAP_MY.3dm` (719 MB, 16,333 objects on
1,948 layers, 11,511 materials; slimmed to a 14 MB `.3dm` and the 3.7 MB underlay). Plan positions come from
the model (feet, mapped about the stage centreline x = −11.075′ and the main-deck downstage edge y = 106.59′).

| Element | In STAGECRAFT |
|---|---|
| Deck | 60′ × 12′ main deck + 40′ × 16′ thrust, 36″ high, graphite. The model's thrust tapers from 59′ to 27′; hire decking can't taper, so the underlay shows the real cut |
| Hero LED | 14.5 × 4.5 m (47′6″ × 14′8″), 6′6″ above the deck, header truss over it |
| Autonomous Wall | 14.5 × 2.0 m of 2.6 mm LED (47′6″ × 6′6″) on the deck under the hero, behind frosted acrylic layers |
| Side screens | inner pair 3.5 × 4.5 m, outer pair 2.5 × 3.5 m, 3:4 portrait, 36″ off the floor, toed out 8.8° to the side wedges, in matte mid-grey shrouds (scenic blocks) |
| Demo desk | 6′7″ × 3′4″ high, house right of centre |
| Lighting | V of angled truss over the thrust (30 movers in the model at ~32′), front truss (14 washes), two electrics of beams, side booms |
| House | 5,611 seats requested in a 150° radial fan (≈5,590 after camera kills; 40 wheelchair spaces), front row 35′6″ from the main deck |
| Cameras | Cam 1 and 4 cross-shooting from the sides, Cam 2 and 3 on the centre platform (38 m), Cam 5 Steadicam on the deck. Look through any of them with the camera button |
| Prompters | 6 × 55″ DSMs at the lip; centre prompter 3 × 5 m at FOH |
| House screens | relay screens 6 × 3.5 m at 20′ (back: delay, front: the presenters' L/R prompters); 9 × 5 m overflow screens on the back and house-left walls |
| Venue | 383′ × 229′ column-free hall, 40′ clear: ballroom shell with the size confirmed (the real room is a hexagon; see the underlay). The Venue layer starts hidden: switch it on in Layers |

Engine additions made for it: a radial fan opening (`seating.fanDeg`, 60–180°, default 90°), up to 8,000
seats, wider LED placement ranges in the panel, and the underlay.

Not modelled natively (see the underlay): the stage stairs behind the LED, the arch geometry in the acrylic
layers, the perimeter LED-bar truss, followspots and audience lighting, FOH risers and on-stage furniture.
