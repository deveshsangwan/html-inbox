# Document design

Read this before writing the markup of a new document. The library shows every document as a picture of its first screen, so the target is a page its reader can **recognise** among fifty others at thumbnail size, before reading the title.

A brand, style guide or look the user asks for replaces the choices below.

## 1. Decide three things

Settle these before any markup, from the actual content:

1. **The finding.** The one sentence the reader should leave with. It leads the page.
2. **The picture.** The form that shows the finding, drawn from the document's own data.
3. **The look.** One dominant colour, a typeface and a layout taken from the subject's world.

| The content is about | A picture that shows it |
| --- | --- |
| Parts of a whole | Treemap, or one wide stacked bar |
| Where time or cost goes | Flame chart, or bars from largest to smallest |
| Before and after | Paired bars or slope lines on one scale |
| What happened when | Timeline spaced by real time |
| Systems calling each other | Sequence or flow diagram with the failing step marked |
| A plan over days or weeks | Calendar grid with the important days filled |
| A choice between options | Options side by side on one scale, the pick marked |
| Many items to decide on | List grouped by verdict, each verdict its own colour |
| A place or a trip | Drawn scene, or the route |
| A short note | Type alone, set large and well spaced |

Looks that came from their subject:

- A half marathon plan on track green, twelve rows of days, the long runs in hi-vis yellow.
- A slow query audit on black, its flame chart in orange and red.
- Four days in Lisbon under a drawn skyline, on tile yellow with dark brown type.
- Pull request triage opening on one solid purple band that says what to merge first.
- Rollout notes in a plain serif on white, because they are only notes.

Find this document's look the same way, from its own subject. Two documents on different subjects should not share a look.

## 2. Build it

- **The first 960 by 1200 pixels are the preview.** Fit the title, the finding and the picture there. Previews run no document scripts, so write the picture into the markup as HTML, CSS or inline SVG. Use scripts to add interaction to a picture that is already drawn.
- **Let colour cover area.** Give the dominant colour a large field, and keep a second colour for the one thing that matters most. Match the size of the field to the occasion. A plan, a trip or a status page can fill the whole page. A review, an audit or a long report is read closely, so put the colour in a full-width opening band or in the picture and set the text on a quiet ground.
- **Set the title large.** 48 to 80 pixels at full width with tight line spacing, over 17 or 18 pixel body text.
- **Choose a typeface with a voice.** The viewer loads no external fonts. Embed a WOFF2 subset as a `data:` URL, or use a stack such as `Charter, "Bitstream Charter", Cambria, serif` for reading, `Rockwell, "Rockwell Nova", "Roboto Slab", serif` for weight, `"Avenir Next Condensed", "Arial Narrow", sans-serif` for dense figures, or `Optima, Candara, sans-serif` for something softer.
- **Let content set the width.** Hold prose near 70 characters. Give pictures and tables the full page.
- **Separate sections with space and type size.** Reserve boxes for things the reader compares or picks between.
- **Label the data directly.** Put names and values on the bars, lines and regions they belong to. Every figure comes from the source material. When the data is thin, draw a smaller picture.

Everything lives in one file. Inline CSS, SVG, canvas and scripts work, as do `data:` images and fonts. The document CSP blocks other external assets.

## 3. Look at it

Render the page in a browser at 960 by 1200, scale the screenshot to 240 pixels wide, and look at the image. The design is finished when all of these hold:

- At 240 pixels wide you can tell what the document is about, and it could not pass for a report on another subject.
- The finding is readable on the first screen without scrolling.
- At 390 pixels wide nothing scrolls sideways except a wide table or diagram inside its own scroller.
- Body text keeps a contrast of at least 4.5 to 1 in both appearances.

Fix what fails and look again. If no browser is available, say in the handoff that nobody has checked the page visually.
