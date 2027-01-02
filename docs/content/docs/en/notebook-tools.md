---
keywords: notebook, pen, eraser, lasso, ruler, stickers, keyboard shortcuts, audio
---

# Notebook tools

Pens, eraser, shapes, lasso, pictures and audio in a notebook – and the keyboard shortcuts that switch between them.

![A notebook while writing: at the top the toolbar with pen, highlighter, eraser, lasso, text and laser pointer, three favourite pens, colours and widths; on the left the sheet overview with two sheets, on the right a lined sheet with handwritten notes on Newton's laws and a sketch](/screenshots/notebook-tools-light.webp "The toolbar of a notebook above a written sheet.")

## Keyboard shortcuts

| Key | Does |
| --- | --- |
| ++P H E L T K++ | Pen, highlighter, eraser, lasso, text, laser pointer |
| ++⌘ Z++ / ++⇧ ⌘ Z++ | Undo / redo |
| ++⌘ C++, ++⌘ V++, ++⌘ D++, <kbd>Delete</kbd> | Copy, paste, duplicate, delete the selection |
| <kbd>⌘</kbd> <kbd>+</kbd> / ++⌘ −++ / ++⌘ 0++ | Zoom in, zoom out, fit to width |
| ++⇧ ⌘ ↵++ | New sheet after the current one |
| ++⌥ ↓++ / ++⌥ ↑++ | Next / previous sheet |
| ++⌘ S++ | Save now |
| <kbd>Enter</kbd> (sheet focused) | Text: open a text box; lasso: select the next item, with ++⇧++ the one before; tape: stick a strip {since=0.18.0} |
| Arrow keys (link or tape focused) | Move it, faster while held; with ++⇧++ change its size {since=0.18.0} |
| <kbd>←</kbd> / <kbd>→</kbd> (bar focused) | To the previous / next button; <kbd>↑</kbd> and <kbd>↓</kbd> choose the tool, colour and width {since=0.18.0} |

On Windows and Linux use <kbd>Ctrl</kbd> instead of <kbd>⌘</kbd> and <kbd>Alt</kbd> instead of <kbd>⌥</kbd>. On an iPad with a keyboard the same shortcuts apply.

## Tools, favourite pens and eraser

Tap the selected tool again (or the gear) to open its settings: line width with presets and a slider, colour with a custom colour (colour area, hex value, eyedropper where the browser has one), and for text the size and font. + saves the current setting as a favourite pen (up to 8, text too); favourites appear in the toolbar and can be reordered or removed with the pencil button next to them. Favourites are kept per device. The eraser has three kinds: whole strokes, parts only (strokes are split, adjustable size) and highlighter only – the writing underneath stays. "Clear page" deletes everything on the sheet after asking; Undo brings it back. {since=0.18.0} On a phone the settings open as a sheet from the bottom with the tool's name; a tap beside it, going back or dragging it down closes it.

**Pen types and scratch-out** {since=0.13.0}. In the pen's panel pick the **pen type**: **Fountain pen** (the width follows the pressure, as before), **Ballpoint** (always the same width, no pressure) or **Brush** (strongly pressure-sensitive, the ends taper – with mouse and finger too). The pen type is kept per device and is part of a favourite pen. Scribble a fast zigzag over strokes and they disappear together with the zigzag; a zigzag over empty paper stays as ink, and text and pictures are never erased. Undo brings the strokes back. To switch it off: input settings → **Scratch out to erase**.

**Restyle text afterwards.** With the Text tool, tap an existing text box: it opens for editing with a bar above it – font, size (presets, slider or a number, 8–96 pt), **bold**, *italic*, underline, alignment (left, centre, right) with line spacing, and colour; ++⌘ B++, ++⌘ I++ and ++⌘ U++ work while typing. Several text boxes at once: select them with the lasso – the selection bar then shows a second row with the same settings, applied to every selected text box; where they differ it shows "—". Each change can be undone on its own. "Edit text" in the selection bar opens a single text box for typing. The Text tool's panel sets how new text looks. In the PDF export, bold and italic use the standard Helvetica, Times and Courier fonts; the handwriting fonts appear as Helvetica there. Older app versions show such text without this styling; if they save the page, the text stays but the styling is lost.

**Move and resize text boxes** {since=0.13.1}. Tap a text box with the Text tool: a frame with two round handles appears around it. Drag the handle on the left (crossed arrows) to move the text box; the handle at the bottom right corner makes the text larger or smaller – the box is always as wide as its longest line. This works with the mouse, a finger and a pen; the keyboard stays open and you keep typing. Without a pointer: ++Tab++ to a handle, then the arrow keys move by 1 pt (with ++⇧++ by 10 pt) or change the size (right/up larger, left/down smaller); ++Enter++ or ++Esc++ goes back to the text. The change is saved once the box is done (++Enter++ or a tap next to it) – as one step you can undo. Several text boxes (also together with strokes) you move and scale with the [lasso](#selecting-with-the-lasso) as before.

## Shapes and ruler

Hold the pen still at the end of a stroke and it straightens into a line, arrow, rectangle, circle, triangle, diamond, polygon or star – squares and circles come out exact, lines snap to 15° steps, ends attach to the corners of other shapes. Keep moving without lifting to resize; Undo brings back the freehand stroke. The **Shapes** tool (S key) draws shapes directly or recognises them when you lift, optionally with a semi-transparent fill or dashed lines; in the tool's panel you pick the line style by its line sample (the name shows as a tooltip). Tap a shape with the lasso to move its corners, rotate or resize it, or change its colour, fill, line style and arrow heads. The **ruler** in the toolbar lies on the page at real scale (cm or inches): move it with one finger, turn it with two (it snaps at 0/15/30/45/60/90°); strokes along its edge come out straight and show their length. The **set square** measures angles between lines, and the **compass** draws circles and arcs of a set radius.

## Selecting with the lasso
With the lasso (key ++L++), tap a stroke or text to select just it, or draw a loop around several. Drag the selection to move it; the four corners resize it (Shift or a finger keeps the proportions), the round handle above it rotates it (snapping to 15° steps). On the iPad, two fingers on the selection scale and rotate it. The bar above the selection changes the colour (custom colours too) and line width, cuts, copies, duplicates, brings to front or sends to back, and deletes. Paste cut ink onto another sheet: tap the sheet, then ++⌘ V++ or "Paste". Copied ink is also put on the clipboard as a picture for other apps. Every action can be undone on its own.

{since=0.18.0} **Size without dragging.** The **…** button (**More**) in the bar over a selection, a picture or a shape opens **Size …**: width and height in points and the rotation in degrees as numbers. Text, pictures, polygons and stars keep their proportions; lines and arrows only have a **length** and a rotation. Several items and handwriting are rotated as a whole, starting from 0°. Afterwards the sheet has the focus again, and the arrow keys move the selection. Drawing blocks and PDF annotations have **Size …** too.

## Converting handwriting to text
When AI is set up on your instance and allowed for the page, "Convert to text" turns the selected handwriting into text with the instance's AI model (it must understand images, e.g. a vision model in Ollama). The selected snippet is sent to the model as a picture. You can edit the recognised text, then insert it in place of the handwriting or next to it, or copy it. The feature is not offered in journals with a PIN or on pages closed to the AI.

{since=0.16.1} With **AI for pictures** on, the button is called **Use AI on this**: it also reads pictures in the selection and takes a [custom instruction](/ai-writing#ai-for-pictures), e.g. to redraw a sketch as a diagram.

## Pictures, stickers and own paper templates

**Pictures and stickers.** Use **Insert** (picture icon) to put a picture from a file, straight from the camera, from the page's pictures, or a sticker on the sheet; you can also paste pictures (++⌘ V++) or drag them onto a sheet. A picture appears in a frame: drag to move, drag a corner to resize (Shift: freely), use the handle above to rotate. The frame offers crop, bring to front/send to back (over or under the handwriting), opacity, duplicate, delete and "Save as sticker". Tap a picture with the lasso to edit it again. Pictures are attachments of the page, included in search and in the PDF export. Your own stickers (from pictures or lasso selections) are visible only to you, in every notebook of the workspace.

**Custom paper templates.** In the paper dialog, **Custom › Add template …** turns a picture or a PDF page (a planner page, say) into paper, stretched or tiled. Templates belong to the workspace; whoever added one (or an owner) can rename or delete it. Sheets keep their paper even when the template is deleted.

## Tape {since=0.13.0}

With **Tape** (the plaster icon in the notebook bar) you cover parts of a sheet – vocabulary, formulas, answers – to quiz yourself. Drag over the sheet and a strip sticks over it; pick its colour in the bar below. A tap selects a strip, **×** or ++Delete++ peels it off. **Done** (or ++Esc++) puts the tape away.

A tap on a strip reveals what is under it – it turns see-through –, a second tap covers it again. This works while no writing tool is in hand: when reading, with the lasso or the laser pointer. **More actions › Tape: reveal all** or **cover all** applies to every strip at once. What is revealed is yours alone and lasts until you reload; the strips themselves are seen by everyone who sees the notebook. Copies, the notebook's trash and archives keep them.

**Flashcards from tape.** **More actions › Flashcards from tape …** (or **Flashcards from it …** in the tape bar) turns the current sheet into [image occlusion cards](/flashcards-occlusion): Flowplan adds a record with a picture of the sheet to the deck you choose, and every strip becomes a mask – one card per strip. You need write access to the deck; it must know image occlusion as a card type, like every deck created with **New page › Database › Flashcards**.

## Recording audio

Tap the microphone in the notebook bar and choose **Start recording**. While it runs (up to three hours), Flowplan remembers for everything you write the moment in the recording. The bar shows the time and the level; you can pause and stop. When you stop, the recording is uploaded and attached to the notebook; it counts against your storage – already while it uploads, together with unfinished meeting recordings and transcriptions. {since=0.11.5} If the page reloads or the connection drops, the recording stays on the device and Flowplan offers to save it the next time you open the notebook. Only the account that recorded it gets that offer; it keeps the recording on the device for that account after a sign-out as well. {since=0.11.5}

To play it, choose the recording in the list. What was written during it starts out faded and appears as the recording reaches it. With **Play from here** (hand icon) or a long press with your finger you jump to the moment something was written. Speed: 1×, 1.5×, 2×. Recordings can be renamed, downloaded and deleted (they go to the trash); they come along with copies and exports of the notebook. In the app, Flowplan needs access to the microphone (Settings › Flowplan › Microphone).
