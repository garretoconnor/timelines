# timelines

Timelines is a vanilla javascript tool for making charts. It draws three kinds,
all from one document, with no build step and no server.

## Timeline

A set of horizontal tracks with time regions on them.

* create multiple rows
* create multiple blocks within a row
* set precise start and end datetimes for blocks
* color-code blocks
* label blocks, rows, or colors

## Spectrum and Grid

Plot points on a 1D spectrum or a 2D field — a positioning chart for anything
that lives between two poles.

* double-click to place a point
* click and drag to move a point
* hold **shift** while dragging to snap to the grid
* hold **alt/option** while dragging to move slowly
* right-click a point to label it, recolor it, or type exact coordinates
* arrow keys nudge a point by 1%; **alt/option** makes it finer, **shift** jumps
  to the next grid line
* name each axis and both of its ends, and pick the two colors its ramp runs
  between
* toggle the grid on and off

## Images

Upload one or more images to build a rectangular, masonry-style gallery below
the active chart. Each image can be associated with a timeline block or with a
point shared by the spectrum and grid. Attachment badges on the chart make
those relationships visible. Images and their associations are included in
saved browser data, JSON exports, shared links, and embeds.

## Everywhere

* label colors, and see them in the legend
* export to and import from JSON
* share your creation with a link or embed

Points sit at normalized 0–1 coordinates, so a chart is resolution-independent:
resizing the window never touches the data.

## Keyboard

Everything is reachable without a mouse. Focus a track lane or the plot field
and press Enter to create; focus a region or point and press Enter to edit, or
use the arrow keys to move it.

## Files

* `index.html` — markup
* `style.css` — styles
* `app.js` — document format, timeline, plot
