# Sketchapp design document

Copy of the design document, December 27, 2026.

## What Sketchapp is

Sketchapp is a personal drawing and animation app for an Android Lenovo tablet and a PC. In place of layers, every picture is a tree of objects, like nodes in Godot: shapes clip what sits inside them, fills and effects stay editable, and light 3D forms can be posed, lit and painted on to help 2D drawings look three-dimensional.

- **Mostly 2D:** 3D exists to support drawing: simple built-in forms, light imported models, a posable figure, lights and shadows. Heavy models are refused so the app stays fast on the tablet.
- **No AI, fully deterministic:** every pen, effect, material, noise pattern and stroke conversion gives the same result for the same input.
- **No paywalls or limits:** no caps on frames, pages or objects beyond what the device can handle.
- **Always works offline:** the app, its fonts, pens, presets and 3D shapes, and all work are stored on the device. Internet is needed only to install the app and download updates.
- **A real installed app, not a browser app:** an APK installed on the Android tablet and an installer for the Windows PC, both built from one codebase with Tauri 2. It opens from its own icon, with no browser involved, and never needs the internet to run. Drawing still uses the planned tech (canvas drawing, pen pressure, three.js for 3D), so nothing in the design changes. The code lives in the `gumenion594-ai/sketchapp` repository, and each version is published as a download on its Releases page. Because it is not from the Play Store, “install unknown apps” is allowed once on the tablet; later versions install over the old one and keep all work.
- **Projects are real files:** every Canvas, Animation, Book and Movie is saved as a file in a folder you choose, not in browser storage. Backup and moving work between the tablet and the PC is copying files (USB cable, cloud drive or SD card). The app has the device’s normal app memory and reads frames from disk as needed, so long Animations stay workable.
- **Web test version while building:** during development the same app also runs as a web page, hosted on GitHub Pages from the repository. After each change, the link is shared in the chat with Claude, and it opens on the tablet or the PC to try out, with nothing to install. Only the final version is downloaded and installed. The web test version keeps work in the browser instead of in files, and is for trying features, not for keeping real work.
- **Built to the owner's taste:** a focused set of tools the owner knows how to use, not a copy of existing apps.

## Documents and library

Work is kept in **collections**, listed in the library's sidebar. Inside a collection you can create the four kinds of document, each with a width and height in pixels, and folders to organise them. Folders can hold documents and other folders, nested as deep as needed.

**Moving:** documents and folders can be moved into and out of folders, and between collections, by dragging them onto a folder or onto a collection in the sidebar, or with a Move to… option that lists every collection and folder. Moving a folder moves everything inside it. Several items can be selected and moved at once.

**Trash:** a special collection at the bottom of the sidebar. Deleted documents, folders and collections go there instead of disappearing, and can be restored to where they were or deleted for good. Emptying the Trash deletes everything in it permanently.

| Document | What it holds | Extra settings |
| --- | --- | --- |
| Canvas | One picture with one object tree. For single drawings and illustrations. | None |
| Animation | Frames, each with its own object tree. | Frames per second, many sounds placed at frames (see Sound) |
| Book | Pages, each with its own object tree. For comic books and illustrated books. | None |
| Movie | A list of Animations that play one after another, like scenes in a film. It holds no drawings of its own, only links to Animation documents. | Order of scenes, trim per scene, transitions, extra audio placed anywhere along the movie |

**Extended canvas:** the size entered on creation is the real canvas, the part that is exported, marked with a red outline. Around it is a larger working area where objects can be drawn and placed without being exported, which is useful for objects entering or leaving an animation's frame. The working area reaches 70% of the canvas's width and height beyond each edge, so there is plenty of room around the canvas; its size is fixed and cannot be changed. Everything in the working area is saved with the document, just like what is inside the red outline, and stays there after closing and reopening; it is only left out when exporting.

**Time-lapse:** every document records how it was drawn, stroke by stroke. The recording can be replayed in the app at any speed and exported as a video. It is stored on the device with the document and can be switched off per document to save space.

### Canvas

- **The basic document:** one picture with one object tree, and no frames or pages. It is the default choice for single drawings and illustrations. A new canvas, frame or page starts white.
- **Same tools everywhere:** every object, pen and top-bar tool works on a canvas exactly as it does on animation frames and book pages.
- **Exported as a picture:** the real canvas, inside the red outline, is exported; the working area around it is not.

### Animation

- **Add frame:** appends a frame that starts as an exact copy of the last frame, object tree included.
- **Move between frames:** step to the previous or next frame, or jump to any frame.
- **Play:** starts from the current frame, with every sound that would already be playing at that frame picked up at the matching point.
- **Controls:** the frame menu sits in the top-right corner, directly above the object panel. Like the object panel, it has an X to close it and give the canvas more room.
- **Storage:** a frame stores only what changed from the frame it was copied from; unchanged objects are shared. Inside a Drawing, the picture is split into tiles (for example 256 × 256 pixels) and only tiles touched by a stroke are stored again.

**Onion skin:** while working on a frame, the frames before and after it show faintly so movement can be judged. It works for every kind of object, not only Drawings: Shapes, keyframed objects, 3D objects, Dummy poses and the Camera.

- **Drawn on top:** the ghosts are tinted, semi-transparent overlays above the current frame (for example red for earlier frames, green for later ones), so solid objects copied into the frame can never hide them.
- **Only what changed:** objects that are the same as in the current frame are not ghosted, so the overlay shows only real movement and stays clean even when almost everything is copied.
- **Outline mode:** ghosts can show as thin tinted outlines of their edges instead of filled shapes, clearest for large solid objects.
- **Selected object only:** an option to show onion skin just for the selected object and its children.
- **Per object:** a toggle leaves one object out of onion skin, for example particles that would only add noise.
- **Camera:** its earlier and later positions show as faint outlines.
- **Settings:** number of frames shown on each side, opacity, tint colours, and on/off. It stays visible while objects are moved, scaled or rotated, and never appears in playback or exports.

**Keyframes:** an object's settings can be fixed on chosen frames, and the app calculates every frame in between with a fixed formula, so the same keyframes always give the same animation. For example, a ball placed at the left on frame 1 and at the right on frame 24 moves across on its own.

- **What can be keyframed:** anything with a number or colour value: position, size, rotation, opacity, colours, gradient ranges, effect and material strength, light position, 3D rotation and Dummy poses.
- **What cannot:** the strokes inside a Drawing, which are still drawn frame by frame.
- **Making a keyframe:** changing a keyframable setting on a frame turns that frame into a keyframe for that setting. Keyframes show as small diamonds on the frame strip. A change made between two keyframes adds a new keyframe there, so only the frames on either side of it are recalculated. Drawing on a frame changes that frame only.
- **Easing between keyframes:** linear (steady speed), ease in, ease out, ease in and out, a custom curve, or hold (no change until the next keyframe).
- **Pose blending:** between two Dummy poses, each joint turns along the shortest path, so the figure moves smoothly from one pose to the next.

### Update all instances

A change made to an object on one frame stays on that frame (and is copied to frames added after it). To carry a change to every frame the object appears in, select it and tap **Update all instances**. It lists the changes made to the object on this frame, each with a checkbox, so only the wanted ones are applied, for example making a bird redder in every frame without copying this frame’s drawing over the others.

- **What can be picked:** settings such as colour, opacity, blend mode, line thickness, Material or Effect settings; children added, removed or changed; renaming; and position, size or rotation.
- **Drawn content is left unchecked by default**, since copying it would make every frame look the same. It can still be ticked on purpose.
- **Moves and resizes** can either set the same value on every frame or shift every frame by the same amount, which keeps the animation and moves all of it, for example nudging a whole walk cycle 20 px to the left.
- **Range:** every frame, only this scene, or from this frame onward.
- **Same object:** an object copied into new frames stays the same object across them, which is how the app knows which instances to update. A Duplicate is a separate object and is not updated.
- One undo step reverses the whole update.

### Sound

Animations have no single soundtrack. Instead, audio is added as **Sound** objects placed at specific frames, so an Animation can hold as many sounds as needed: music, dialogue, sound effects.

- **Starting at a frame:** a Sound plays from the frame it sits in, to the end of its audio (or its trimmed end), carrying on through later frames and scenes.
- **Not copied by default:** a Sound has “Don’t copy to next frame” switched on when added, so it is not restarted on every new frame. Copying it again starts a second, separate playback.
- **Where it sits:** a child of a Scene or a Default. It draws nothing, so its place in the list does not change the picture. The eye mutes it; the Reference toggle keeps it playing while you work but leaves it out of exports.
- **Sound editor:** its own menu, opened from the Frames box. It works like the Movie editor: the scenes in order along a timeline, with frame thumbnails, and every Sound as a clip on a lane, starting at its frame. Here you can:
  - drag a clip to start at another frame (the Sound object moves to that frame)
  - trim its start and end, or cut it into two Sounds
  - stretch it (change speed, with a “keep pitch” option)
  - set volume, fade in and fade out, and loop
  - mute or solo a lane, scrub, and play from any point
- **One thing, two views:** the editor and the Sound object’s settings change the same values; editing either updates the other.
- **Export:** all Sounds are mixed into the MP4, the same mix every time. A Movie plays each Animation’s mix, with the Movie’s own audio on top.

### Frames and scenes

The frame menu has two buttons:

- **New frame:** adds a frame that copies the last one, as before.
- **New scene:** starts a new scene, beginning with a fresh frame.

In an Animation, the Canvas object holds only two kinds of children, side by side and in any order: **Default** objects and one **Scene** object. Everything else goes inside one of them.

- **Default objects:** for things that last across scenes, such as a background, a set, a recurring character, a camera or a filter. Every new frame and every new scene starts with the same Defaults as the frame before. They can still be changed on any frame, and a change carries forward to the frames after it. There can be as many Defaults as needed: they can be added, renamed, deleted and moved above or below the Scene.
- **Scene object:** exactly one per frame, for things that belong to the current scene. Its children carry over when adding a new frame in the same scene, but a new scene starts with an empty Scene. It cannot be deleted, but it can be renamed and moved between the Defaults. It starts as Scene 1, Scene 2 and so on, and no two scenes can share a name.
- **Order works as usual:** a Default above the Scene is drawn behind it, for example a background or background colour that stays the same between scenes. A Default below the Scene is drawn on top of it, for example a permanent filter: add a Default below the Scene, put an Effect in it, and it lasts for as long as that Default is kept.
- **New Animations** start with a Default called Background, holding the white Background color, above Scene 1.
- **Viewing scenes:** the frame menu has a scene picker to show all scenes or just one. With one scene picked, the frame strip shows only its frames and play loops only that scene.
- **Frame strip:** shows where each scene starts, labelled with the scene’s name.
- **Don’t copy to next frame:** a toggle in every object’s parameter menu, off by default. When it is on, the object is left out of every new frame, so each new frame starts without it; useful for frame-by-frame line art, drawn fresh on each frame with onion skin showing the previous one. On a Default or a Group, it applies to everything inside. (Leaving things out of the next scene needs no toggle: that is what the Scene object is for.)
- **Transitions between scenes:** adding a Transition object as a child of a Scene plays a transition effect at the end of that scene, such as a fade, crossfade or wipe into the next scene. The same effects are used between Animations in a Movie.

Canvases and Books keep a plain Canvas object with its Background color, and no Defaults or Scene.

### New layout for Animations (planned, being rethought)

The user is rethinking how things are drawn in an Animation. This would probably replace the Scene object and the Defaults described above. Not built yet: the app still works as described in Frames and scenes.

**Big groups instead of a Scene.** Every frame has the same few big groups:

- **Backgrounds:** what is behind everything.
- **Moving objects:** the things that are actively moving.
- **In front:** things that appear in front of everything.
- **References and storyboard:** reference pictures and storyboard sketches.

**Scenes move to another editor.** Scenes can still be created and named, but in a separate editor instead of in the object list.

**New frame gives a choice:** start blank, or copy the previous frame.

Still to decide:

- [ ] What a blank frame keeps: nothing at all, or still the Backgrounds?
- [ ] Are References and storyboard left out of exports, like other Reference objects?
- [ ] Can more big groups be added, or the four renamed?
- [ ] Where do the Camera, sounds and Transitions go without a Scene object?
- [ ] What happens to Animations already made with scenes?

### Camera

Animations have a **Camera** object: a rectangle with the same proportions as the canvas that marks what is shown in each frame. Playback, the Export view, exports and Movies show only what is inside it, scaled to the export size.

- It can be moved, resized and rotated on any frame, and keyframes animate it smoothly for pans, zooms and tilts.
- It stays inside the real canvas (the red outline), never out in the working area.
- It lies on the main canvas plane only: it cannot be placed on a Mesh, Plane or any other object, and it can only be a child of the Scene or of a Default. In a Default it carries over between scenes; in the Scene it belongs to that scene.
- One Camera per frame. With no Camera, the whole canvas is shown, as before.
- In the 2D view the area outside the Camera is dimmed; in the 3D view the Camera shows as a rectangle on the canvas plane.
- Exports keep the canvas’s pixel size, so zooming the Camera in enlarges the canvas’s pixels; for close-ups it helps to make the canvas larger than the size the video needs.

### Book

- **Add page:** a new page starts blank; it does not copy the previous page. Books have no frames per second, sound or playback.
- **Controls:** the page menu sits where the frame menu does. It can be closed with its X the same way.
- **Comics:** each panel is a Shape, so its art stays inside the panel. A speech bubble is a Shape with a Color fill and a Text child.
- **Illustrated books:** the story text is a Text object placed beside or over the art.

### Movie

- **Adding animations:** import single Animations from anywhere in the app, or a whole folder at once, in which case every Animation inside it is added in the folder's order. They can then be reordered by dragging, and the same Animation can be used more than once.
- **Linked, not copied:** a Movie always plays each Animation as it is now, so fixing a frame in the Animation fixes it in every Movie that uses it. Deleting an Animation that a Movie uses asks first.
- **Clipping animations:** each Animation in the Movie can be clipped to start and end on any frame, so only part of it is used.
- **Transitions:** between Animations, a plain cut, a fade through black or white, or a crossfade, with an adjustable length. Calculated the same way every time.
- **Sound:** by default the Movie plays each Animation's own sounds, as mixed in its Sound editor. Extra audio can also be added at any point in the Movie, clipped to start and end where wanted, and its volume set; several can be placed along the Movie.
- **Play:** the Movie menu has a play button, and playback can start from any point, full-screen like the Export view.
- **Size, speed and export:** the Movie has its own size in pixels and frames per second; Animations of a different size are fitted inside it and keep their own timing. It exports as one video (MP4).

## Object system

Each canvas, frame and page is a tree of objects in place of a layer stack. The Canvas object (the root of the tree) is always the whole canvas, and every other object, 3D objects included, is its child or a deeper descendant. 2D and 3D objects can be nested in any combination: a 3D object can be the child of a 2D object and the other way round.

**Background color:** every new Canvas object automatically gets a Color child called Background color, white by default; this is why a new canvas, frame or page starts white. It can be recoloured, hidden or deleted, but not renamed. Without it the canvas has no fill at all: in both the 2D and 3D view only its outline marks its borders, and 3D objects behind the canvas can be seen through it. In an Animation it sits inside a Default object called Background, so it carries over to every frame and scene.

- **Nesting:** any object can have children. What a child shows is limited by its parent (see Clipping and editing rules).
- **Drawing order:** objects lower in the list are drawn on top of the ones above them. This is the reverse of most drawing apps.
- **Rearranging:** drag objects to change their order or to move them under a different parent.
- Hold a row for a moment, then drag it with a finger or the pen to move it above, below, or inside another object. Locked objects show a padlock icon.
- **Every object has:**
  - a name: a new object gets a default name such as "Drawing 1" or "Shape 2", which can be changed at any time in the object's parameter menu
  - a type symbol (for example a thick circle outline for Shape, a capital T for Text, a brush for Drawing, a dot filled with its colour for Color)
  - an opacity from fully transparent to fully opaque, a blend mode, and a show/hide toggle (an eye icon); hiding an object also hides all of its children

**Transforming objects:** any object, 3D ones included, can be moved, resized, stretched or squeezed along one direction, mirrored horizontally or vertically, and rotated. All of these are one tool, the Move button in the top bar. With it on, dragging the object moves it, corner handles resize it, side handles stretch or squeeze it, a rotation handle turns it, and two buttons mirror it. A transform applies to the object and all of its children, so moving a Shape carries its Drawing, Color and Mesh children with it.

**Object panel:** can be closed to give the canvas more room, and opened again. Any object with children has an arrow that shows or hides its children in the list.

**Hiding:** every object has an eye (hide button), including ones that are not visible by themselves: the Canvas object, Groups, Default, Scene, Shapes, Cutouts and Lighting. Hiding one of those hides everything under it, and hiding a Lighting object turns its light off. hiding an object hides its children too. Children keep their own eye setting, so when the parent is shown again each child comes back as it was; while the parent is hidden, the children’s eyes show greyed out. **Solo:** a long press on an eye shows only that object (and the parents it needs in order to appear) and hides everything else, until the eye is tapped again.

**Cannot be hidden by parent:** a toggle in every object’s parameter menu, off by default. When it is on, the object ignores its parent’s eye and only follows its own: hiding the parent hides the parent’s own look but not this object. The hidden parent still works as its canvas and limit, it just isn’t drawn. This works with every object that can have children: any of them can be hidden while such children stay visible. For example, a Drawing painted on a sphere Mesh with this toggle on stays visible, wrapped around the sphere’s shape and turning with it, while the sphere itself is hidden. The same works for a texture inside hidden Text, or a colour on the strokes of a hidden Drawing. Exports follow the same rule: the object is exported, its hidden parent’s own look is not. Objects with the toggle on show a small pin next to their eye in the object panel.

**Cannot draw on hidden objects:** a hidden object can’t be drawn on, erased, filled or lasso-selected. That includes an object hidden only because its parent is hidden (unless its Cannot be hidden by parent toggle is on). Trying shows a short message asking you to show it first. The one exception is Object view, where the object you are viewing can always be drawn on.

**Lock:** a toggle in every object’s parameter menu, off by default. A locked object can still be selected, shown, hidden and have its parameters changed, but it can’t be drawn on, erased, filled, lasso-selected, moved or deleted. Locking a parent locks everything inside it, and a parent can’t be deleted while anything inside it is locked. Locked objects show a small lock icon next to their name in the object panel.

**Previews:** each object in the list shows a small preview of how it looks, to the right of its name: Drawings, Shapes, Cutouts, Lines, Gradients, Images, Patterns, Noise, Text and Meshes, plus Materials (a small ball in that material) and Effects (a split before/after picture). Objects where a preview wouldn't help have none: the Canvas object, Groups, Lighting, Dummies, and Colors (their symbol already shows the colour).

**Duplicate, delete and rename:** every object, frame and page can be duplicated, deleted and renamed. A duplicate is placed right after the original and includes all of its children. Frames and pages get default names (such as "Frame 12" or "Page 3") that can be changed.

**Remove parent:** an option in an object’s options that removes only its direct parent, not the object. The object (and its brothers and sisters under that parent) move up one level, into the parent’s place in the list and in the same order, keeping all their own children. Since the parent is gone, they are no longer clipped by it. Higher parents are not touched. Not available when the direct parent is the Canvas (or a Scene or Default in Animations), which can’t be removed. One undo step brings the parent back.

**Merging:** two objects of the same type that sit next to each other in the list can be merged into one. Their children are kept under the merged object.

| Type | Result of merging |
| --- | --- |
| Drawing | One Drawing holding the strokes of both |
| Shape, Cutout | One region covering both areas |
| Line | One line, joined at the nearest ends |
| Group | One Group holding the children of both |
| Text | One Text object, with the second text after the first |

For the other types, such as Color or Mesh, merging is not offered.

**Parameter menu:** each object has a parameter menu that holds all of its settings: name, opacity, blend mode, show/hide, and the settings of its type, such as a Color's colour or an Effect's strength (see the Settings column under Object types).

**Reference toggle:** every object's parameter menu has a Reference toggle. With it on, the object (and its children) still shows while drawing, but is left out of the Export view and of every export. This turns anything into a drawing aid: an imported photo, a rough sketch, guide lines, a Mesh to trace from. It is on by default for Dummies. Objects marked as Reference show a small magnifying glass in the object panel. (This replaces the separate Reference object type: a reference picture is now an Image with the toggle on.)

**Blend modes:** each object's blend mode sets how its colours mix with what is drawn beneath it. Opacity sets how much of it shows; the blend mode sets how it mixes.

| Mode | What it does | Typical use |
| --- | --- | --- |
| Normal | Covers what is below, like paint. The default. | Most objects |
| Multiply | Only darkens: white disappears, colours darken what is below and keep its detail. | Shading and shadows |
| Screen | Only lightens: black disappears, colours brighten what is below. | Soft light, haze, glow |
| Add | Adds colour values together, so bright areas burn quickly to white. | Fire, sparks, neon, strong light |
| Overlay | Raises contrast: lightens light areas and darkens dark ones; mid-grey has no effect. | Colour mood, paper and canvas texture |
| Color | Takes only hue and saturation, and keeps the brightness of what is below. | Recolouring without repainting, tinting |

## Object types

The app has 24 object types. Drawing is the one used most.

| Type | Symbol | What it does | Settings |
| --- | --- | --- | --- |
| Canvas | Filled circle | The whole canvas: the root of the tree, a plane in 3D space that every object, 2D or 3D, descends from. Always comes with a Background color child (white). Cannot be deleted. | Canvas size |
| Group | Filled circle (same as Canvas) | Holds objects together so they move, transform and hide as one, without clipping them. | Name, opacity |
| Drawing | Brush | Holds the pen and eraser strokes made in its area. The only object you can draw or erase on. | Opacity, even line thickness (on or off) |
| Shape | Thick circle outline | An enclosed region made of control points. Its children show only inside that region. | Control points, smoothness between points |
| Cutout | Segmented (dashed) circle | The opposite of a Shape: its children are hidden inside the region and show only outside it. | Control points, smoothness between points |
| Line | A plain line | A vector line made of control points that stays sharp at any size. | Control points, thickness (can be 0, making the line invisible), smoothness between points |
| Color | Dot in its own colour | Fills its whole parent Shape, or the canvas, with one colour. Also usable as a 3D texture. | Colour |
| Gradient | Two right-pointing arrows, one above the other | Fills its parent with a linear or radial gradient. Also usable as a 3D texture. | Type; colours: one colour in shades (light to dark, to lighter, to darker or to see-through), or two to eight colours, each with its own position (each opens the colour menu; the gradient shifts through the hues between them); space evenly, reverse; range, strength |
| Image | A basic picture icon | An imported picture. Also usable as a 3D texture. | Position, size |
| Material | Cube with diagonal line hatching | Changes how its parent looks, using a preset such as metal or glass. Works on 2D and 3D objects. Does nothing under an object with no visible content of its own, such as a Group. Directly under the Canvas object it changes the canvas plane itself: Glass makes the canvas see-through, so 3D objects behind it show. | Preset, strength, preset-specific settings |
| Pattern | 3 × 3 checkerboard | An imported image repeated across its whole parent Shape, or the canvas. | Source image, scale |
| Noise | Wavy line | A pattern generated from noise or a formula, covering its whole parent Shape or the canvas. Three looks: Smooth (soft, cloudy blending), Pixelated (the same noise in square blocks of a chosen size, for a retro or digital look) and Dotted (the noise turned into dots whose size or density follows it, like print halftone or grain). Same seed, same result every time. | Look (smooth, pixelated, dotted), noise type or formula, scale, contrast, seed; pixel size for Pixelated; dot size, spacing and grid or scattered placement for Dotted |
| Text | Bold capital T | Text placed on the canvas. | Font, size, colour, other text styles |
| Effect | Magic wand | Applies one preset effect across its whole parent Shape, or the canvas (see Preset effects). | Effect type and its settings |
| Mesh | Cube | A simple, lightweight 3D form on the 2D canvas: cube, sphere and other basic shapes, or an imported lightweight model (for example glTF or OBJ, up to a set size limit). Color, Gradient, Image and Drawing children act as its textures. | Position, rotation, scale |
| Dummy | Filled figure like a restroom sign (round head, body, two legs) | A lightweight posable human figure built from simple forms, like a wooden art mannequin. A drawing aid: its Reference toggle is on by default, so it is left out of exports unless switched off. | Body proportions, preset poses |
| Lighting | Sun | A light that shades 3D objects (Meshes and Dummies) and makes them cast shadows. | Light type, colour, strength, direction or position |
| Particle | A few scattered dots of different sizes | Emits many small particles from its parent's area or outline: dust, snow, rain, sparks, smoke, bubbles, leaves. Especially useful in animation, where the particles move from frame to frame by themselves. Its children set what one particle looks like (for example a small Drawing of a leaf); with no children, particles are simple dots. Fully deterministic: the random scatter comes from a seed number, so the same settings always give exactly the same result on every playback and export, and changing the seed gives a new variation. | Emit from area or outline, rate, lifetime, speed, direction and spread, gravity and wind, size and colour over lifetime, spin, fade in/out, seed. Presets: dust, snow, rain, sparks, smoke, bubbles, leaves. |
| Plane | A flat square tilted in perspective (a parallelogram) | A flat 2D surface that lives in 3D space, like a sheet of paper or a card. It can be moved, scaled and rotated in the 3D view, and its children are drawn on its surface, so a drawing on a Plane tilts and turns with it. Useful for floors, walls, signs, paper cut-out scenes and flat characters standing in a 3D scene. It takes part in the 3D scene with Meshes: real depth, light and shadows. | Width and height, position, rotation and scale in 3D, one-sided or two-sided, casts and receives shadows. |
| Hatching | Four parallel diagonal lines | Fills its parent with hatching strokes, like a texture. Six modes: Simple (one set of parallel lines at any angle), Double (two sets of lines crossing, each at its own angle, so 0° and 90° gives a square grid and 45° and 135° a diagonal cross-hatch), Dots (stippling), Concentric (circles around a centre point that can be dragged anywhere, like ripples or a target), Follow the line and Follow the shape. In follow-the-line mode the strokes run parallel to a Line parent and bend with its curve; like Text on a Line, they are not limited to the Line's thickness but are bounded by the next shape above it (for example the Shape the Line sits in). Follow the shape works the same way for a Hatching inside a Cutout or a Shape: the strokes are copies of that outline, each one bigger than the last by the same spacing, so a triangle gives bigger and bigger triangles around it, like contour lines. They are not limited to the Cutout itself but are bounded by its parent (the Hatching’s grandparent), so the rings fill the space around the shape out to that edge. Children of a Hatching show only on its strokes, so a Gradient under it colours the hatch lines. 3D objects are canvases too: a Hatching under a Mesh or Plane is drawn on its surface, so hatching on a ball curves with the ball and hatching on a Plane tilts with the Plane. | Mode; angle (Simple) or two angles (Double), set with a dial or by typing degrees; distance between strokes; stroke thickness (dot size for Dots); stroke colour, opacity. The pattern is fixed and deterministic, so it does not shimmer between animation frames. |
| Camera | A small film camera | Animations only. A rectangle with the canvas’s proportions that marks what is shown in each frame; it can pan, zoom and rotate over time. Lies on the main canvas plane, inside the red outline, and can only be a child of the Scene or a Default. See Camera under Animation. | Position, size and rotation, all keyframable. |
| Transition | Two overlapping frames | Animations only, and only as a child of a Scene. Adds a transition effect over the last frames of that scene, leading into the next one: fade to black or white, crossfade into the next scene’s first frames, wipe, slide, iris (circle closing in) and similar. Its place in the tree does not matter; it always acts on the end of its scene. One per scene. Calculated the same way every time. | Effect, length in frames, direction (for wipe and slide), colour (for fades), easing. |
| Fractal | A spiral made of smaller spirals | Available in every document type. Draws a fractal from a formula you pick, filling its parent like a Pattern or Noise does (clipped by the parent Shape, or the canvas). Formulas: Mandelbrot, Julia, Burning Ship, Newton, Sierpinski triangle and carpet, Koch snowflake, Dragon curve, Barnsley fern, Fractal tree (branching) and Flame-style swirls. A Color or Gradient child recolours it. Every value can be keyframed, so zooming into a Mandelbrot or slowly morphing a Julia set works in Animations. Pure maths: the same settings always give the same picture. | Formula, iterations (detail), zoom, centre (draggable on the canvas), rotation, formula-specific values (Julia constant, power, branch angle and length ratio for trees), colouring (palette, smooth or banded, inside colour), line thickness for line-based fractals, seed (fern and flame). |
| Sound | Speaker with sound waves | Animations only. An imported audio clip (WAV, MP3, OGG and similar) that starts playing at the frame it is placed in and plays to its end. “Don’t copy to next frame” is on by default. Only a child of a Scene or a Default. Edited on the timeline in the Sound editor (see Sound). | Audio file, start frame, trim start and end, speed (stretch) with keep pitch, volume, fade in, fade out, loop. |
| Video | Film strip | Animations only. A video imported as a reference for drawing over, like motion capture or rotoscoping. Placed on a frame, it is split into one picture per frame at the Animation’s speed: that frame shows the video’s first picture, the next frame the second, and so on. It plays only on frames that already exist and stops at the last one; New frame carries it on until the film ends. Every frame it is on has an instance of it, and all instances are linked, so changing the opacity, blend, position, size or Video fps on one frame changes every frame. Video fps below the Animation’s holds each picture for a few frames (like animating on twos) while keeping real-time speed. It sits under the drawings so they can be traced over it. Always a Reference (shown while drawing, left out of exports). Only a child of a Scene or a Default. Its own sound is not played (import it as a Sound if needed). | Video file, start frame, video fps, size, opacity, blend, length in frames. |

**Making Shapes, Cutouts and Lines:** draw them as one stroke with the pen, and the app turns the stroke into a few control points joined by smooth curves. The points can then be moved one by one, added or removed, and the smoothness setting controls how rounded the curves between them are. The conversion is a fixed algorithm, so the same stroke always gives the same points.

**Extract lines:** an option in an Image’s parameter menu that turns the picture into line art. It creates a Drawing child holding only black lines along the image’s edges: the outer outline and the edges inside it, such as folds, features and where one colour meets another. It uses classic edge-detection maths (for example the Canny method, or a difference-of-Gaussians filter for a softer, inked look), not AI, so the same image and settings always give the same lines.

- **Settings, with a live preview before confirming:** amount of detail (how strong an edge must be to become a line), line thickness, smoothing, ignoring specks smaller than a set size, and line colour (black by default).
- **Best on:** clear photos and drawings. Noisy or blurry photos give messier lines, so lowering the detail helps.
- **Afterwards:** the result is an ordinary Drawing, so lines can be erased, drawn over or recoloured, and it is created with Cannot be hidden by parent already on, so hiding the Image leaves only the lines (still held in the image’s area).

### Material presets

A Material changes the look of the object it sits under, on 2D and 3D objects alike. Every preset is deterministic.

| Preset | Look |
| --- | --- |
| Metal | Strong, sharp light spots and reflections; darker in between. |
| Glass | Mostly transparent, showing what is underneath, with bright edges and a few highlights. |
| Plastic | Smooth, with one soft, bright highlight. |
| Matte | No shine at all; soft, even shading. |
| Rubber | Dull, with a faint, wide highlight. |
| Water | Transparent, with gentle distortion of what is underneath and soft highlights. |
| Cardboard | Brown and dull, torn in places so the straight ridges show. |
| Liquid chrome | Mirror-like and flowing, with smooth, wavy bands of bright and dark. |
| Tinfoil | Silver and crinkled, with many small, sharp creases that catch the light. |
| Gold | Polished warm yellow metal, with deep orange-brown shadows. |
| Copper | Polished reddish-orange metal, with dark brown shadows. |
| Wood | Brown, with grain lines and rings, and a soft, low shine. |
| Translucent plastic | Lets light and colour through, but blurs what is behind it. |
| Polychrome | Shiny, with rainbow colours that flow across it and shift with the shape. |

Cardboard, liquid chrome, tinfoil, gold, copper, wood and polychrome have a colour of their own. Material colour sets how much of it covers the object’s own colours. What is painted on a 3D object stays on top of its material. Texture size (or Wave size, or Colour band size) can be changed, and liquid chrome and polychrome can move in animations. The textures are free (CC0), from ambientCG and Poly Haven.

On 3D objects, Materials respond to Lighting objects. On 2D objects, the look is built from the parent's outline, for example highlights along one edge.

### Preset effectswell

Every effect is deterministic and has adjustable settings.

- **Black and white**
- **Colour filters:** tint the area with a chosen colour.
- **Pixelate:** adjustable pixel size.
- **Invert:** reverse the colours.
- **Blur:** make the image less sharp, with an adjustable amount.
- **Edges:** show only the outlines of shapes.
- **Contrast:** raise or lower contrast.
- **Saturation:** raise or lower colour intensity.
- **Posterize:** cuts the colours down to a few flat bands, like a screen print or cel shading. Settings: number of levels per channel (2–16, default 4), an optional “Keep hue” mode that bands only brightness so colours don’t shift, and an optional dither (none, ordered, noise) to soften band edges. Deterministic: the same picture and settings always give the same result, so it holds steady across animation frames.
- **Simplify (value study):** made mainly for reference images, to see the big shapes of light and shadow. It first smooths away small details, then sorts every pixel by brightness into a few groups, and paints each group one flat colour. Unlike Posterize it works on brightness, not on each colour separately, so it gives clean shapes instead of noisy patches. Settings: number of groups (2–6; 2 is a classic black-and-white notan), simplify amount (how much small detail is merged away, and specks smaller than a set size removed), where each group starts (draggable markers on a brightness bar, with a live preview), and colouring: **Greys** (black to white), **Palette** (pick a colour per group, for example black, red, yellow and white), or **Keep colours** (each shape filled with the average colour of the image there). Deterministic: the same image and settings always give the same shapes. Works on any object, but is most useful on an Image with the Reference toggle on.
- **Light and dark (planned):** turns every light spot pure white and every dark spot pure black, with no greys in between, so it is different from Black and white. A Cutoff slider sets how bright a spot must be to turn white. It works like an effect, on any object. For an Image, it could also make a new Drawing, like Extract lines does. Simplify with 2 groups in Greys comes close already; this one is a simple version with a single slider.

## Clipping and editing rules

A Shape limits both what its descendants show and where you can draw.

- **Clipping:** everything under a Shape shows only inside that shape. This includes 3D Meshes and Dummies: any part outside the shape is hidden.
- **Drawing needs a Drawing object:** you can only draw or erase while a Drawing object is selected.
- **Drawing stays inside its shape:** when the selected Drawing sits under a Shape, strokes and erasing outside that shape have no effect.
- **Fills follow their parent:** Color, Gradient, Pattern, Noise and Effect always cover the whole Shape they sit under, or the whole canvas when they sit under the Canvas object. They can have children, but a child placed under one of them behaves exactly as if it sat directly under that Shape.
- **3D textures:** a Color, Gradient or Image placed under a Mesh paints that mesh.

**Drawings, Lines and Text clip their children too:** a child of a Drawing shows only where something has been drawn, a child of a Line shows only on the line (except Text, below), and a child of a Text object shows only inside its letters. Erasing part of the drawing removes the child there as well. For example, a Gradient under a Drawing colours only the strokes, and a Pattern under a Text fills only the letters.

**Images use their visible pixels as their outline:** an imported image with transparency, such as a PNG with a see-through background, counts only its visible (non-transparent) pixels as its area. Its children show only there, and moving or selecting the image uses that outline. Images without transparency, such as JPGs, use their full rectangle.

**Text on a Line is the exception:** a Text object placed under a Line follows the line and curves along it, and it stays visible outside the line's thickness. With the thickness set to 0, the line itself is invisible and only the curved text shows.

**Cutouts invert the clip:** children of a Cutout show only outside its region, which punches a hole through them.

**Groups do not clip:** a Group only holds its children together.

**Left out of exports:** any object with its Reference toggle on (on by default for Dummies) shows while drawing but never appears in the Export view or in exported pictures, animations or books. Hidden objects are left out too.

**Shape outline while editing:** when a Shape, or any object under it, is selected, the Shape's outline is drawn on the canvas as a thin dashed line, so it is clear where its children will show. With the Shape itself selected its control points also appear; with a child selected only the outline shows. The same applies to Cutouts. The outline is a helper only and never exported.

## 3D on a 2D canvas

A 3D object is a small canvas wrapped around a 3D form, placed in the picture like any other object. It is there to help drawings look three-dimensional, not to model.

### The 3D objects

- **Mesh:** a built-in form (cube, sphere and other basic shapes) or a light imported model (for example glTF or OBJ, up to a size limit).
- **Dummy:** a posable figure like a wooden art mannequin, with adjustable proportions and preset poses. Never exported.
- **Lighting:** a light that shades 3D objects and makes them cast shadows.

### The surface is a canvas

Objects placed under a Mesh, Plane or Dummy land on its surface instead of on the main canvas. They follow its curves and stay in place when the object is moved or rotated. Planes are canvases in exactly the same way: everything under a Plane is drawn on its surface, which is simply flat, so it tilts and turns with the Plane in 3D space.

- **Drawing:** paints directly onto the surface, like texture painting in Blender. Turning a cube shows the sides painted earlier.
- **Shape and Cutout:** drawn on the surface, where they limit their children. A Shape around one face of a cube with a Color under it paints only that face.
- **Color, Gradient, Image, Pattern, Noise, Hatching and Text:** wrap around the surface as textures.
- **Material:** gives the surface a look such as metal or glass, which responds to Lighting objects.
- **Imported models:** painting works on models that come with a texture layout (UV map). Models without one get a simple layout generated automatically, which may show seams.

### Where 3D objects sit in the picture

- **The canvas is a plane in 3D space.** In the 3D view the canvas shows as an upright plane with its red outline. The 2D view looks straight at that plane from a set distance, so it appears as a flat picture, and that picture is what gets exported.
- **2D objects lie on the canvas plane**, stacked by list order as usual (lower in the list is drawn on top).
- **3D objects can be in front of or behind the canvas.** In front, they cover the canvas and cast shadows on it. Behind, they are hidden by it, unless the canvas is see-through: with its Background color deleted, or with a Glass Material directly under the Canvas object.
- **Between 3D objects, real depth decides.** They can pass through each other and cast shadows on each other and on the canvas.
- **More surfaces in space:** extra Planes can be added as children anywhere, for example to put a drawn bush on a Plane in front of a 3D character so it covers its feet.
- **Nesting:** 3D objects can be children of 2D objects and 2D objects children of 3D objects; a child is limited by its parent as usual.

### 2D view and 3D view

The drawing screen has two view modes, switched with a 2D/3D toggle:

- **2D view:** the default screen, looking straight at the canvas plane from a set distance, so it appears as a flat picture, where all drawing happens.
- **3D view:** shows the scene from a free camera that can be orbited, panned and zoomed: the drawing plane (the canvas, with its red outline) and every 3D object around it, including Meshes, Planes, Dummies and Lighting sources. Tapping an object in the 3D view selects it, both on screen and in the object panel, and it can then be moved, scaled and rotated in 3D with the Move tool. The 3D view is only for arranging; the exported picture is always what the 2D view shows.

**Lighting** sources show in the 3D view as a small sun or lamp that can be tapped and moved. Their settings: type (sun, point light or spotlight), colour, strength, direction or position, softness of shadows, spotlight angle, and ambient (fill) light.

**Coloured light:** a Color added as a child of a Lighting object sets the colour of its light, for example an orange sunset sun or a blue lamp, and everything it lights and every shadow it softens picks up that colour. Several coloured lights can be mixed in one scene. This is an exception to the usual rule: under a Lighting object, a Color tints the light instead of filling an area.

### Dummy menu

A Dummy can be moved, scaled and rotated like any object, in both views. Its pose and body are set in its own Dummy menu:

- **Posing:** tap a joint (head, neck, shoulders, elbows, wrists, hips, knees, ankles, spine) to select it, then rotate it. Child joints follow, so turning a shoulder moves the whole arm. Preset poses (standing, walking, running, sitting, reaching) can be a starting point.
- **Proportions:** set as ratios, such as head to height (how many heads tall), wingspan to height, shoulder width to height, leg length to height, and smaller ones like forearm to upper arm or hand to head. Changing a ratio keeps the current pose.
- **Default:** every new Dummy starts as one standard adult figure in a neutral standing pose; custom proportions can be saved as presets to reuse.

**Face:** the Dummy's head has simple, low-detail face landmarks: eye areas (shallow sockets), a nose, a mouth line and ears. They are not a real face, just enough to show which way the head faces and tilts, and where the features sit for drawing proportions and perspective.

### Rotation animation tool (idea)

A tool for animating rotation. It does not only turn things around a point, but also shows them turning as seen from different angles. Not designed or built yet: the user is still thinking about it and will explain more later.

Two ways to get there, from the user:

- **With a Plane:** put the drawing on a 3D Plane, tilt the Plane, and do a simple rotation on it.
- **With a formula, staying flat:** seen from an angle, a circle becomes an ellipse, so things turn along an ellipse instead of a circle. For a point at distance r from the centre, turned by angle t: across = r × cos(t), up and down = r × sin(t) × k. The viewing angle sets k: 1 is seen from straight above (a circle), 0 is seen from the side (a line). The part r × sin(t) also says what is nearer, so things at the front can be drawn larger and in front, and things at the back smaller and behind.

### Grid object (planned)

The user wants a Grid object: a grid you add to the picture like any other object, with different types to choose from. There will be both interior and exterior grids. Not designed or built yet.

- **Interior grids:** for drawing the inside of a place, such as a room with its floor, walls and ceiling. The user’s example: a room seen towards one corner, with two walls, the floor and the ceiling all covered in squares that get smaller towards the corner (two-point perspective), in thin black lines on white.
- **Exterior grids:** for drawing outside, such as buildings and streets.
- **Different views:** each grid can be seen from different heights and angles, such as bird’s-eye view (from high above), ground view (from low down, near the ground), and more.

**Built by code:** the app draws every grid itself from its settings, with formulas; no grid pictures are used. So the lines stay sharp at any size, and the view, the room’s size and the size of the squares can be changed at any time.

**Interactive:** the grid is adjusted by dragging it on the canvas, like the perspective ruler in Clip Studio Paint, which the user pointed to. Ideas taken from it: dragging the eye level (horizon) and the vanishing points, tilting the eye level, and lines that snap to the grid’s directions while drawing, with snapping turned on or off. Clip Studio Paint can also use a 3D box as a room, with a perspective ruler that comes from it.

To confirm with the user: whether exterior means buildings and streets, which types of each there should be, and whether the grid is only a guide (Reference, not exported) or can also be part of the picture.

### Reference tools (to research)

More drawing aids for referencing, beside the Dummy. Not designed or built yet: the user is researching which open-source tools to use. Like the Dummy, whatever they add would have Reference on by default (shown while drawing, left out of exports).

- **Face expressions:** an open-source tool or model for posing a face (smiling, angry, surprised, looking around and so on), to draw expressions from.
- **Face shadows:** an open-source tool for seeing how light and shadow fall on a face from a chosen light direction.
- **Public domain art search:** a source where art in the public domain can be searched easily, to study and use as reference. It could become another source in Search pictures online…, next to Openverse and Wikimedia Commons.
- **Free 3D model search:** like Search pictures online… for 2D references, a search for free 3D models (people, animals, furniture, buildings and so on) that can be added to the picture as a 3D object with Reference on, to draw over and from any angle. The user will find the tool or site to search with later.

Open: which tools to use (the user will pick), and whether each runs offline inside the app or needs the internet.

### Open-source code we could use (ideas)

Libraries with permissive licences (MIT, BSD, ISC, Apache, Unlicense), so their code can go straight into Sketchapp, keeping their licence notice. Not built yet; check each licence again before using it. GPL apps (Krita, Pencil2D, Blender, Synfig) are left out: their code can’t be copied in without making Sketchapp GPL too.

- **perfect-freehand (MIT):** smooth strokes that change width with pressure. Could improve the Inker and Pen.
- **lazy-brush (MIT):** a “rope” stabiliser: the line follows the pen at a set distance, so lines are smooth without the lag of the current smoothing.
- **libmypaint (ISC):** MyPaint’s brush engine, with hundreds of free brushes. Would need building for the web (WebAssembly).
- **OpenToonz (BSD):** animation tools to borrow from: colouring line art, closing gaps automatically, cleaning up rough lines.
- **imagetracerjs (Unlicense):** turns pixels into vector lines, for the planned Extract lines.
- **MediaPipe Face Landmarker (Apache 2.0):** finds about 470 points on a face in a photo, plus expression values (smile, frown, raised brows); works offline. A candidate for Face expressions above.

Picked first: lazy-brush or perfect-freehand (smooth lines with less lag), then MediaPipe for faces, then imagetracerjs for Extract lines.

### Same projects on every device (planned, maybe)

The user wants to work on the same projects from the PC, the Lenovo tablet and a phone. Not built yet. The idea, without a server of our own:

- **A synced projects folder:** projects are already real files in a folder you choose. Put that folder in a sync service on every device, and the same projects show up everywhere. Free options: **Syncthing** (open source, no account, syncs straight between your own devices over Wi‑Fi or the internet, works on Windows and Android) or a cloud drive such as Google Drive.
- **Picks up changes:** the app notices when a project changed on another device and reloads it (or offers to, if it is open with unsaved work).
- **No lost work:** if the same project was changed on two devices before they synced, both versions are kept (for example “Portrait (tablet)” and “Portrait (PC)”) and you choose which to keep. A project open on one device shows a note on the others (“Open on the tablet”).
- **Phone:** the same Android app, with a layout for a small screen (panels slide up from the bottom, bigger touch targets). To decide: a full editor or mainly for viewing, quick sketches and references.
- **Web version:** it keeps its projects in the browser, so it stays separate; it can still export and import project files.

Needs first: project export and import (project files). Open: Syncthing or a cloud drive; how much of the editor the phone gets.

## Drawing tools

The drawing tools sit outside the object panel and act on the selected Drawing object.

- **Pen selection:** many built-in pens, including pens where stylus pressure controls size or opacity, plus import of custom pens. A smudge pen mixes and drags colours already on the canvas, like wet paint.
- **Pen edit:** basic settings for the selected pen, such as size, opacity, smoothing and how pressure affects it. A Drawing also has an even line thickness setting: when it is on, every stroke in that Drawing uses exactly the selected pen size, whatever the pressure.
- **Eraser selection:** separate from pen selection, with a few different erasers (for example hard, soft and pressure-sensitive). The size of the active pen or eraser is set in the pen edit menu.
- **Colour selection:** tapping the colour circle opens the colour menu: a saturation and brightness square, a hue bar, the colour's code, and a colour picker (eyedropper) for taking a colour from the canvas. The colour menu can also save colours as swatches, keeps a row of recently used colours, and shows matching colours for the current one: complementary, analogous, triadic, split-complementary, and lighter and darker shades. The same colour menu opens wherever a colour is chosen, such as a Color object or a gradient's start and end colours. Swiping left or right on the colour icon changes saturation; swiping up or down changes lightness (up = lighter, towards white; down = darker, towards black).
- **Canvas navigation:** on the tablet, pinch with two fingers to zoom in and out and drag with two fingers to move around. On a PC, use the mouse wheel to zoom.

### What the eraser works on

The eraser works on the selected object, and on every 2D object where erasing makes sense, not only Drawings:

- **Drawing:** erases the strokes themselves.
- **Text, Image, Shape, Cutout and Line:** erasing hides parts of the object with an erase mask, so it stays editable: text can still be retyped, a Shape's control points still moved, an image still swapped. The mask moves, scales and rotates with the object and can be cleared or inverted in the parameter menu.
- **Color, Gradient, Pattern, Noise and Effect:** erasing removes them from parts of their parent, for example taking a gradient's shading off one area or keeping an effect out of a corner.
- **Particle:** erasing hides particles inside the erased area.
- Erasing hides the matching part of the object's children too, following the clipping rules.

No 3D erasing: the eraser does nothing on Meshes, Planes, Materials, Lighting and Dummies, and is greyed out while one of them, the Canvas object or a Group is selected.

## Top bar helpers

The top bar holds drawing aids and history controls.

- **Move:** moves, resizes, stretches, squeezes, mirrors and rotates the selected object together with all of its children.
- **Symmetry:** works on the selected Drawing. While it is on, every stroke is mirrored automatically across the symmetry line, so one side is drawn and the other appears by itself. Two types: Line symmetry mirrors across one line, which can be dragged anywhere on the canvas and rotated to any angle. Radial symmetry repeats each stroke around a centre point, with the number of repeats chosen (for example 6 for a snowflake or 12 for a mandala); the centre can be dragged anywhere.
- **Perspective guides:** places guide lines only; it never bends or snaps strokes. Any number of vanishing points can be created, giving 1-, 2-, 3- or more-point perspective, plus spherical (fisheye) perspective with curved guides. The guides stay visible when another object, or no Drawing, is selected, until they are switched off.
- **Shape tools:** one button in the top bar opens a single menu with every basic drawing shape: circle, ellipse, square, straight line and draw by points. Draw by points places a point with each tap and finishes with a double-tap; the smoothness of the curve through the points can then be adjusted. The button shows the last shape used.

  **Straighten every stroke:** a toggle under Straight line in the Shapes menu. While it is on, you draw freehand with any pen as usual, and when you lift the pen the stroke is replaced by the straight line that best fits it (a best-fit line through all the points the stroke passed, cut to where the stroke started and ended). It stays on until switched off, so a whole set of lines can be drawn quickly. The line keeps the pen, colour and size; its thickness follows the stroke’s average pressure, with an optional taper at the ends. Extra options: snap the angle to 15° steps (always including horizontal, vertical and 45°), and, when Perspective guides are on, snap to the nearest vanishing point. Strokes that are clearly curved can be left as drawn instead (a “Leave curves alone” option with a straightness threshold). The fit is plain geometry, so the same stroke always gives the same line. The top-bar Shapes button shows a small marker while the toggle is on.

  **Clean curves:** a toggle next to Straighten every stroke, for curves. You draw freehand as usual, and when you lift the pen the wobbly stroke is replaced by a clean, smooth curve that best fits it, keeping the pen, colour, size and pressure changes. Settings: **Cleanup** (a little: only removes the shake; a lot: one long sweeping curve), and **Keep corners** (sharp turns stay sharp instead of being rounded off). It stays on until switched off. Plain geometry, so the same stroke always gives the same curve.
- **Undo and redo:** step back through changes and forward again.

**Fill bucket:** a top-bar button with two options: colour fill and gradient fill. It works on the selected Drawing: tapping inside an area enclosed by that Drawing's lines fills it with the current colour, or with a gradient between a start and an end colour. The fill is made as a Shape traced from that area with a Color or Gradient under it, so it stays editable: its colour can be changed later, and Gradients, Patterns or Materials can be added under the same Shape. Small gaps in the line art are closed automatically, up to an adjustable gap size.

**Export view:** a top-bar button, next to Export, that shows only the part of the canvas that will be exported (the real canvas inside the red outline, without the working area, onion skin, objects marked as Reference, or hidden objects) and removes everything else from the screen: menus, panels and toolbars. The only thing left is one button to leave the view. In animations and books it shows the current frame or page.

**Object view:** a top-bar button (next to Export view) that shows only the selected object and what is inside it, zoomed to fill the screen, over a light checkerboard so see-through parts show. Everything else is hidden, but the object’s parents still clip it, so it looks exactly as it does in the picture. Drawing, erasing and changing settings all still work. Tapping another object in the Objects panel switches the view to it; the × on the “Object view” label goes back to the normal view.

**Top bar icons:** Symmetry is a square cut in half by a dashed vertical line, with one half shaded. Perspective is two lines narrowing towards a point they never reach, crossed by two horizontal lines. Export view is four frame corners around a small rectangle.

**Lasso selection:** a top-bar button for selecting part of the selected object by drawing a loop around it. What it selects depends on the object type:

| Selected object | What the lasso selects |
| --- | --- |
| Drawing | Part of the drawn picture |
| Shape, Cutout, Line | A group of control points |
| Mesh or Dummy (through its Drawing) | Part of the paint on its surface |

**Duplicate inside the same Drawing.** While a lasso selection is active, a small bar shows **Duplicate**, **Delete** and **Done**. Duplicate leaves the original pixels where they are and gives you a floating copy in the same Drawing object (no new object is made); drag it into place and press Done. Ctrl+D does the same on a keyboard.

For other types, such as Color or Effect, the lasso is greyed out. A selection gets the same handles as the Move tool, so it can be moved, resized, stretched, mirrored and rotated. It can also be copied, cut, pasted, deleted, or turned into a new object of the same type placed right after the original.

## Screen layout

The frame or page menu sits in the top-right corner, directly above the object panel. Both the frame or page menu and the object panel can be closed with an X. The canvas fills the middle, with the top bar above it.

*Diagram: Frame menu and object panel share the right edge (tablet screen, landscape · proposed layout)*

Top bar: move, symmetry, perspective, shapes, undo, redo\
Tools · Pens · Pen edit · Erasers · Colour · Colour picker · side: to decide\
Canvas · pen draws, fingers move and zoom\
Frames or pages · add, move between, play · fps and soundtrack\
Object panel · Base · Shape · Color · Drawing · Mesh · Text · lower in the list · is drawn on top

The tools column is shown on the left as a starting point; its side is still to be decided.

## Decisions before building

- **Drawings are pixels:** a Drawing stores pixels at the canvas's full resolution, covering the working area as well as the real canvas, which the smudge pen, watercolour, oil and painting on 3D surfaces need. Shapes, Lines and Text stay editable by their points and settings. Equal line thickness applies while drawing.
- **Pen and fingers:** the pen draws. One finger does nothing, so a palm can rest on the screen. Two fingers pinch to zoom and rotate the view. A two-finger tap undoes, a three-finger tap redoes.
- **Selecting on the canvas:** with the Move tool on, tapping the canvas selects the object under the tap; otherwise objects are selected in the object panel.
- **Tablet and PC:** no server of our own. Projects move between devices, and are backed up, by exporting and importing a project file (for example through Google Drive or a USB cable). Planned (maybe): working on the same projects from the PC, the tablet and a phone; see Same projects on every device.
- **Size limit:** a maximum canvas size (suggested 4096 px on the long side), to be checked against the tablet's real memory in the first build.
- **Undo:** 100 steps per document, kept while the document is open.
- **Effects:** an Effect changes its parent and the children above it in the list (the ones drawn beneath it). Children below it, drawn on top, are not affected.
- **3D objects in the 2D view:** they can be moved, scaled and turned flat on the screen in the 2D view; full 3D rotation and moving in depth happen in the 3D view.
- **Frame strip:** animations and books get a strip of small frame or page thumbnails, which can be scrolled, tapped to jump, and dragged to reorder.
- **Export formats:** PNG for canvases and pages; MP4, GIF or a PNG sequence for animations; PDF for books.
- **Fonts:** a few built-in fonts that work offline, plus importing your own font files.
- **Particles in a still picture:** a Particle in a canvas or book page shows one frozen moment, chosen by its seed.

### Starting pens

- **Pen:** the basic pen. A clean, solid, fully opaque line with no texture, for colouring everything cleanly.
- **Pencil:** grainy, slightly transparent, darker with more pressure.
- **Inker:** smooth line art that tapers with pressure, thin to thick.
- **Watercolour:** transparent, soft edges, colour builds up where strokes overlap.
- **Oil brush:** thick paint that picks up and mixes the colours under it.
- **Smudge pen:** mixes and drags colours already on the canvas.
- **Highlighter:** a flat, transparent marker that does not darken when going over its own stroke again in one go.
- **Charcoal:** dusty, grainy strokes that catch the paper texture, rough soft edges, and can be smudged with the smudge pen.
- **Acrylic:** thick, opaque, flat-bodied paint that covers what is under it, with visible bristle marks and less blending than oil.
- **Pastel:** soft chalky colour that skips over the paper grain on light pressure and fills in on heavy pressure; layers of colour blend lightly.
- **Shadow pen:** instead of painting a fixed colour, it darkens whatever is already there, so an orange jacket gets a darker orange. Going over the same spot builds the shadow up. By default it only darkens, with no colour shift. Optionally it can tint the shadow with a chosen colour (cool blue for daylight, warm brown for lamplight, and so on), or match the lighting: when the drawing has Lighting objects, the tint follows their ambient light colour automatically. It works like painting with the Multiply blend mode, worked out from the colour below, so it always gives the same result. Settings: strength, tint (none, a chosen colour, or match lighting) and tint amount. A matching **light pen** does the opposite for highlights, lightening what is underneath, with the same tint options.
- **Pixel pen:** for pixel art. You pick a pixel size first, and while the pen is selected the canvas is split into a grid of square or hexagonal pixels. Drawing fills whole pixels.

More pens and custom pens can be added later.

**Pixel pen.** Its settings are squares or hexagons, pixel size (1 to 128 px, hexagons from 4), pen width in pixels, opacity, smoothing, and showing or hiding the grid. The settings also say how many pixels of that size fit on the canvas. The grid is never exported, and it shows only when the pixels are big enough on the screen. The grid belongs to the Drawing, so it still fits after the Drawing is moved. Picking the Pixel pen also sets the eraser to **Pixels**, which erases whole pixels; another pen brings the old eraser back. The Shapes menu, Symmetry and Fill work with it too.

**Custom brushes.** Any pen can be copied into a custom brush and edited in the brush editor: tip (round, square, chalk, bristle, or an image tip), hardness, roundness, angle, follow direction, spacing, scatter and jitter, size and opacity pressure with a pressure curve, flow, paper grain, wet edges, mixing, merge mode, and “dabs pile up in one stroke”. A live preview shows the stroke. Brushes can be exported as .sketchbrush files and imported again; GIMP .gbr tips and plain images can be imported as tips (Photoshop .abr, Krita .kpp and Procreate .brushset are not supported).

**Downloaded brushes.** The app ships extra image-tip brushes (flat, rake, paint sketch, texture, splatter, stars, leaves, cracks) made from David Revoy’s free Krita brush kit (CC-BY 4.0); the credit is shown in the brush’s settings and in the README.

**Pencil grain.** The pencil uses a paper grain texture: light pressure only touches the raised parts of the paper, full pressure fills it in. There are no fixed white specks.

## Open questions

- [ ] Which Dummy poses come built in (standing, sitting, walking, running)?
- [ ] Custom pens: which settings can be changed, and what file format an imported pen uses (an image used as the pen tip, or Sketchapp's own pen file)?
- [ ] Stylus: Lenovo Tab Pen Plus (an active pen with pressure, tilt and side buttons). In the first build, test in the installed app on the tablet which of these come through: pressure, tilt, and whether the side buttons can be used (for example to hold for the eraser or the colour picker).

## Build progress

### Version 0.1: library and drawing canvas

The first working version is in the `gumenion594-ai/sketchapp` repository: a Tauri 2 project (Android and Windows) around a Vite + TypeScript app, with a GitHub Pages workflow for the web test version.

- **Library:** collections, new Canvas documents with size presets (up to 4096 px), rename, move between collections, Trash with restore and delete forever. Animation, Book and Movie show in the New document dialog as “Later”. Folders come later.
- **Canvas:** red outline around the exported area, working area around it (half the canvas size each side by default, changeable on the Canvas object), saved but not exported.
- **Pens:** Pen, Pencil (grainy; the same stroke always gives the same result), Inker, Highlighter, each with size, opacity and smoothing; Eraser with size and strength. The pen’s eraser button erases and the barrel button picks a colour.
- **Gestures:** pen draws, one finger does nothing, two fingers pan, zoom and rotate (snaps straight near 0°), two-finger tap undo, three-finger tap redo. On PC: mouse draws, wheel zooms, Space or middle button pans, keyboard shortcuts.
- **Objects:** Canvas, Background color, Drawing, Color, Group. Children clipped to their parent, eye on every object, long-press an eye to solo, Cannot be hidden by parent, Reference toggle, opacity, blend modes, previews next to names, reorder and put inside / take out.
- **Move tool:** tap an object to select it, drag to move it.
- **Undo:** 100 steps per open document, covering strokes, moves and object changes.
- **Export view** and **Export** to PNG or JPG at half, full or double size.
- **Saving:** automatic. In the web test version work is kept in the browser; the installed app will save project files.
- **Drawing storage:** pixels are kept in 256 px tiles that only exist where something is drawn, so the working area costs nothing until used.
- **Object view:** added in the top bar; shows only the selected object, big, and you can keep drawing on it.
- **Matching the design (v0.2):** dark UI like the preview; full top bar (Move, Lasso, Symmetry, Perspective, Shapes, Fill, Undo, Redo, Object view, Export view, Export); Pen edit button; shapes with Straighten every stroke and Draw by points; colour and gradient fill; lasso move; line and radial symmetry; 1-, 2- and 3-point perspective guides; the working area fixed at 70% past each edge; Remove parent; Lock; no drawing on hidden objects.
- v0.3: custom brush type and brush editor, downloaded brushes with credit, grainy pencil, white canvas by default, padlock lock icon, hold-and-drag rearranging, object icons as in the table, the 2D object types (Shape, Cutout, Line, Gradient, Image, Pattern, Noise, Text, Hatching, Fractal, Effect) each with their settings, and lasso Duplicate inside the same Drawing.
- v0.4 Animation: New document offers Animation with a speed (6–30 fps, changeable later). New Animations start with a Default called Background (white Background color) above Scene 1. The Frames box sits above the object panel and closes with its X (a Frames button in the top bar brings it back). It has a strip of frame thumbnails: tap to jump, hold and drag to reorder, scene names where each scene starts, and diamonds on the selected object’s keyframes. Below it: previous/next frame (also arrow keys), play/pause (also Enter), frame counter, fps, onion skin (tap to switch, the arrow for settings), New frame, New scene, Delete frame, and a scene picker (all scenes or one). Frames share unchanged pixel tiles and only copy a tile when it is drawn on, in memory and in storage. Built: Don’t copy to next frame, keyframes with easing (steady, ease in, ease out, ease in and out, hold) and Remove keyframe, onion skin (tinted, only what changed, outlines only, selected object only, per-object leave-out, camera ghosts), the Camera (size, rotation, kept inside the red outline), playback and the Export view through the Camera, and export to MP4, GIF, PNG frames (.zip) or the current frame as PNG. Undo jumps back to the frame a change was made on. Not built yet: Update all instances, Sound and the Sound editor, Transitions, a custom easing curve, Book and Movie.
- **v0.5 Sound and Transitions (built).** Sound object (Add → Animation → Sound imports a file; it starts on the frame it sits in; Don’t copy to next frame is on; only in the Scene or a Default; the eye mutes it; Reference plays while working but is left out of exports). Playback follows the sound clock and picks up sounds already playing. Sound editor from the Frames box: scenes and frames along a timeline, one lane per sound with its waveform, drag to move it to another frame, drag the ends to trim, cut at the playhead, volume, fade in/out, speed with keep pitch, loop, mute and solo, tap the frame numbers to scrub. The panel shows the same settings. Transition object (one per scene, right inside the Scene, the same on all its frames): fade to black or white, crossfade, wipes, slides, iris, length in frames; used in playback, the Export view and exports. MP4 export carries the sound (AAC, else Opus); the PNG zip includes sound.wav. Sound files are saved with the document.

  *Decisions made while building:* a Sound’s settings are the same on every frame it is in; trimming the start moves the sound’s start frame so the rest stays in place; a cut makes a second Sound named “(2)” starting at the playhead; the part of a sound after the last frame shows hatched and is not heard; a Transition’s last frame stays just short of the next scene for crossfade, wipes and slides (no doubled frame); fades and iris reach full black.
- **v0.6 Update all instances (built).** In an Animation, an object that is on more than one frame has an Update all instances… button in its panel. It lists what differs from the same object on the frame before (or after): settings, name, position, size and rotation, children added or removed, changes inside children, and drawn content (unticked by default). Each has a switch. Moves and resizes can set the same value or shift by the same amount. Range: every frame, only this scene, or from this frame onward. One undo step reverses it.

  *Decisions made while building:* “changes made on this frame” means what differs from the nearest other frame that has the object (you can pick before or after); copying drawn content shares the pixels with this frame until either is drawn on; keyframe marks are not copied with an update.
- **Fix: hidden objects stay in the Objects list.** Hidden objects (and everything under them) used to vanish from the list, so a hidden Canvas couldn’t be shown again. They now stay, greyed out, with a crossed-out eye.
- **v0.7 Custom easing curve (built).** The keyframe easing menu has Custom curve…: a graph (across = time to the next keyframe, up = how far the setting has changed) with two handles to drag, a dot and a ball showing the movement, and presets (Steady, Gentle, Fast start, Slow start, Overshoot, Anticipate, Back and through, Snap). Handles can go above the top or below the bottom, so a move can overshoot or pull back first. A small preview of the curve and Edit curve show under the easing menu. One undo step.

  *Decisions made while building:* the curve is a cubic curve from start to end with two handles (the same kind as CSS easing curves); switching from a named easing starts the curve from a matching shape.
- **v0.8 Reference picture search (built).** When the device is online, Add → Search pictures online… (under Draw) opens a search: type words, pick a source, tap a picture. No AI, just image search. Sources inside the app: Openverse and Wikimedia Commons (free pictures, no account). Google Images can’t be shown inside an app, so Open in Google Images opens it in the browser; save a picture there and use Add → Image. The chosen picture comes in as an Image with Reference on (shown while drawing, left out of exports), named after the picture, with its title, author, licence and a link to its page in the Image’s settings. An Image’s settings also have Replace from online search…. Offline, the search says it needs the internet.

  *Decisions made while building:* Wikimedia is asked with the app’s name in the Api-User-Agent header, as Wikimedia asks apps to do; pictures are scaled down to 2048 px on the long side like imported images; when a site doesn’t allow downloading a full picture into the app, a smaller copy is used where one exists.
- *Also decided:* Wikimedia Commons is the default source and Openverse the second, because Openverse limits searches without an account (heavy use would need a free Openverse registration, which could be added to Options later). The last source used is remembered.
- **v0.9 Book (built).** New document → Book. Pages, each with its own Canvas tree (Background color and Drawing 1), in a Pages box where the Frames box is (close with its X, open again from the top bar). Add page puts a blank page after the current one; tap to jump, hold and drag to reorder, delete, arrow keys to turn pages. No frames per second, sound, playback or onion skin. Export: PDF of all pages, PNG pages in a zip, or this page as PNG. One undo step per page change, and undo goes back to the page it happened on.
- **v0.9 Movie (built).** New document → Movie (size = video size, default 24 fps). A Movie holds no drawings, only links to Animations, so a fixed frame shows in every Movie. The Movie editor: a player on top (play from any point, frame by frame, scrub, full screen), the scenes along the bottom (Add animation picks Animations in the order to play them, or a whole collection; hold and drag to reorder; the same Animation can be used again), and extra audio below. Tapping a scene: start and end frame (clip it), Open animation, Use again, Remove, and the transition into the next scene (cut, fade through black, fade through white, crossfade; length in frames). Tapping an audio clip: start time (or start at the playhead), trim start and end, volume, remove. With nothing selected: size, frames per second, and Play each Animation’s own sounds. Animations of another size are fitted inside and keep their own speed. Exports one MP4 with the sound mix. Undo and redo for every change.

  *Decisions made while building:* Movie transitions sit across the cut (half at the end of one scene, half at the start of the next); a scene’s own sounds stop where the scene ends in the Movie; a deleted Animation shows as “Missing animation”; moving an Animation that a Movie uses to the Trash, or deleting it forever, asks first and names the Movies (in the Trash it still plays); “Add a whole collection” stands in for folders until folders exist (oldest first); PDF pages without a background are white.
- **Hatching: Follow the shape (built).** New Hatching mode. Inside a Shape or a Cutout it draws copies of that outline, each bigger than the last by the Spacing (a triangle gives bigger and bigger triangles, a square bigger squares). Under a Cutout the rings fill the space around it, bounded by the Cutout’s parent. Under a Shape they go around the Shape, outside it, bounded by the Shape’s parent. Spacing, Thickness, Colour and Line opacity work as in the other modes. If the Hatching isn’t inside a Shape or Cutout, its settings say so and it draws plain lines until it is.

  *Decisions made while building:* corners stay sharp (a triangle stays a triangle, it doesn’t round off), and Smoothness on the Shape or Cutout rounds the rings the same way. Follow the line is still to be built. Also fixed: an outline drawn with the pen that ends exactly where it started (like a triangle) used to be turned into only 2 points and refused.
- **Fill: Close gaps (built).** The Fill bucket’s settings have Close gaps (0 to 40 px, 8 px by default, 0 = off), as the Fill bucket description asks. An opening in the line art narrower than that counts as closed, so the fill stays inside an outline that doesn’t quite meet instead of flooding the whole picture.

  *Decisions made while building:* the gap is measured in canvas pixels, like Grow under lines. Tapping in a spot narrower than the gap size (like a thin stripe between two lines) falls back to a plain fill so it still works. The fill goes a pixel or two into the opening and stops there. Found while drawing a test portrait in the app, where tapered line ends left tiny gaps. Still not built from that description: making the fill an editable Shape with a Color under it (today it paints into the selected Drawing).
- **Video reference and Copy previous frame (built).** Add → Animation → Video picks a video file and splits it into one picture per frame, starting on the current frame, with a progress bar and Cancel. It plays on the frames that exist and stops at the last one; New frame carries it on until the film ends (then it’s left off). All instances are linked: opacity, blend, position, size and Video fps change on every frame. Panel: Video fps, Size, Fit to the canvas, Go to its first frame, and a note with its length and which frames it plays on. Always a Reference (left out of the Export view and exports). The Fill bucket ignores it so fills follow your own lines; the colour picker can pick from it. The Frames box has a new Copy previous frame button: it replaces the frame with everything on the frame before it (drawings included, sharing pixels until drawn on), keeps the frame’s own Sounds and Videos, and is one undo step.

  *Decisions made while building:* pictures are stored as JPEGs at most 960 px on the long side, saved with the document, so the video file itself isn’t needed again. The video’s own sound isn’t played (add it as a Sound). Changing the Animation’s fps keeps the film at real-time speed. Copy previous frame doesn’t work across a scene change. First tried showing frames that don’t exist yet as faded film thumbnails after the last frame (tap to create them); dropped at the user’s request in favour of playing only on existing frames.
- **Colour circle swipe and pencil grain fix (built).** Swiping on the colour circle in the left column now works as the Colour selection section describes: sideways changes saturation, up or down changes lightness, whichever way the swipe starts, with a small readout of the new value next to it. A tap without moving still opens the colour menu, and the swiped colour goes into the recent colours.

  *Pencil:* the paper grain used to sit in exactly the same place for every stroke, so going over a spot again kept hitting the same pits and left the same light specks. Now the grain is shifted and turned for each stroke (worked out from the stroke’s first point, so a stroke is still repeatable), and overlapping strokes fill each other’s specks in. Measured on five passes over one band: light specks dropped from 4.5% to 1.1%. One stroke still shows the paper grain as before. This applies to every grainy brush (Pencil, Charcoal, Pastel, Watercolour and custom brushes with grain).
- **Faster drawing (done):** while you draw, only the part of the screen the stroke touched is redrawn, and the canvas is set to low-latency so pen marks reach the screen sooner. Measured on a busy picture: about 25 ms per frame before, about 1 ms after. The whole screen is still redrawn when you lift the pen, and also while an Effect is visible, onion skin is on, or playback is running. Smoothing in Pen edit adds some lag on purpose (Inker starts at 0.55); lower it for lines that follow the pen more closely.
- **Clean curves (built).** In the Shapes menu under Straighten every stroke. When the pen lifts, the stroke is replaced by the smoothest curve that stays close to what was drawn; the ends stay where they were drawn, and a loop whose ends nearly meet is closed smoothly. Cleanup (starts at 40%) sets how far the curve may move from the stroke, relative to the stroke’s size. Keep corners (on at the start) finds sharp corners by checking whether two straight lines fit better than one bend; a very shaky line can still fool it. With Straighten every stroke also on, Leave curves alone is switched on too: straight strokes become lines and curved ones become clean curves. Works with every pen except the eraser and the smudge and mix brushes. The marker on the Shapes button shows while it is on.
- Speed-up of the whole app (done). Measured on a busy test picture on a computer, not yet on the tablet. Panning and zooming: 86 ms per frame before, under 1 ms after (the last picture is moved along, then drawn sharp again when you stop). Lifting the pen: about 89 ms before, 15 to 23 ms after. Drawing with a black and white Effect on: 102 ms before, 1.4 ms after; with a blur Effect: 133 ms before, 3.4 ms after. Lifting the pen with onion skin on: 256 ms before, 4 ms after. Large charcoal and watercolour brushes: about 4 to 6 times less work. Animations keep played frames in memory, so loops play more smoothly. Pictures look the same as before, except that Pixelate blocks and Posterize dots now stay in place on the picture when you pan.
- Shapes from a Drawing: “Make shapes from the lines” finds the areas the lines enclose and adds one Shape for each inside the Drawing, behind its lines. It has a setting to close small gaps. A Color directly under the Drawing colours only the lines; a Color inside one of its Shapes fills that area.
- Fill bucket: makes the same kind of editable Shape, and tapping an area again recolours it.
- Extract lines: turns a photo or picture into a Drawing with only its lines.
- Editing: handles to resize, stretch, turn and mirror; lasso copy, cut, paste and new object; hard, soft and pressure erasers that also work on Text, Images, Shapes, fills, Effects, Materials and Particles; merging; Text and Hatching along a Line; built-in and imported fonts; saved and matching colours; spherical and free perspective; frame and page actions; previews and the pin in the object list.
- Library: folders, selecting several documents, Trash for folders and collections, project files to save and open, time-lapse, and a phone layout.
- 3D: Mesh (cube, ball, cylinder, cone, pyramid, ring, capsule, or an imported GLB, glTF or OBJ up to 8 MB), Plane, Dummy with poses, joints and body proportions, Lighting (sun, lamp, spotlight), shadows on the canvas, and drawing directly on the surface. The bucket fills one side of a cube at a time. The 3D button opens a view to look around and move, turn and size objects.
- Material: metal, glass, plastic, matte, rubber and water, on flat and 3D objects.
- Particle: dust, snow, rain, sparks, smoke, bubbles and leaves. They move by themselves in animations, and a Drawing inside sets how one looks.
- Bugs fixed: a deleted frame losing its drawing after Undo; Undo in the middle of a stroke; autosave dropping a lasso selection; the eraser grabbing Shape points; Enter pressing the last button again; cut-off buttons in the Frames box; an error when opening a document before its pens had loaded.
- Checked in a desktop browser only. The speed of 3D on the tablet is not measured yet.
- Gradients with more colours: one colour in shades, or two to eight colours. Each middle colour can be slid along the gradient on the canvas or in the menu, and can be keyframed. The gradient fill of the bucket has the same options. Tapping beside the Fill menu to close it no longer fills by accident.
- New materials: cardboard, liquid chrome, tinfoil, gold, copper, wood, translucent plastic and polychrome, on flat and 3D objects. Liquid chrome bends the shape of a 3D object into folds (not of a Dummy or an imported model). Translucent plastic really blurs what is behind it. An empty Shape is filled with its material.
- Pixel pen: pixel art on a grid of squares or hexagons, with a Pixels eraser. A pixel the pen only grazes stays empty, so slanted lines come out clean. On 3D objects it fills pixels too, but the grid lines are not shown there yet.

**Decisions made while building Animation.** A new scene starts with one empty Drawing inside its Scene, so you can draw straight away. Onion skin only shows frames of the same scene. Keyframes are worked out only between two keyframes of the same setting; frames before the first or after the last keyframe keep their own values. A new frame copies the last frame’s objects without their keyframe marks. MP4 uses H.264 where the device can make it, otherwise VP9 inside the MP4.

**Next:** test on the tablet with the Tab Pen Plus, then the list below.

### Not built yet

From comparing this whole document with the app’s code. Everything not listed here was found in the app.

Everyday drawing:

- [x] Move tool: handles to resize, stretch, mirror and rotate (it only drags now)
- [x] Lasso: resize, rotate and mirror a selection; copy, cut and paste; turn it into a new object; select control points of Shapes and Lines (it moves, duplicates and deletes parts of Drawings now)
- [x] Eraser: hard, soft and pressure kinds, and erasing on Text, Images, Shapes, fills and Effects (it works only on Drawings now)
- [x] Colour menu: saved swatches and matching colours
- [x] Even line thickness setting on Drawings
- [x] Fill as an editable Shape (it paints into the Drawing now)
- [x] Merging objects
- [x] Text that follows a Line, a Line thickness of 0, built-in fonts and importing fonts
- [x] Hatching: Follow the line
- [x] Extract lines from an image
- [x] Simplify: speck size, and choosing the palette colours
- [x] Perspective: spherical, and more than 3 vanishing points
- [x] Object list: previews for more object types (only Drawings and Colors have them), and the pin next to the eye for Cannot be hidden by parent
- [x] Duplicate and rename a frame or page (New frame copies the last frame now)

Files and library:

- [x] Projects as real files, with export and import
- [x] Folders, selecting several documents, and dragging documents into folders or collections
- [ ] Installable Android and Windows versions to download
- [ ] The same projects on every device by themselves (project files already move them by hand; the phone layout is built)
- [x] Time-lapse recording

Big new parts:

- [x] 3D: the 3D view, Mesh, Plane, Dummy, Lighting and painting on surfaces
- [x] Material, with its presets
- [x] More Material presets: cardboard, liquid chrome, tinfoil, gold, copper, wood, translucent plastic and polychrome
- [x] Particle
- [ ] Rotation animation tool: turning around a point, and as seen from different angles (idea, the user will explain more)
- [ ] New layout for Animations: big groups instead of the Scene object, scenes in their own editor, and a blank or copied new frame (planned, being rethought)
- [ ] Grid object, with interior and exterior types (planned)
- [ ] Light and dark effect: pure black and white, with an adjustable cutoff (planned)

Still open in 3D:

- [ ] The shadow pen matching the light
- [ ] Water that bends what is underneath (it is see-through with ripples and highlights now)
- [ ] Lasso, symmetry, perspective guides and point handles on a 3D surface (pen, eraser, fill, shape tool, outlines and Move work there)
- [ ] Moving a Dummy’s joints in the 2D view by tapping them (tap them in the 3D view, or pick them from the menu)
