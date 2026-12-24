# Page

Page is an ebook reader app that operates entirely locally on Android devices.
Readera has this very weird caching bug where deleted or moved files will continue
to be listed, which is frustrating. Alternatives either have awful user interfaces,
have ads or require a subscription. Page will be fast, simple to navigate and a
distraction free environment to read epub, mobi or pdf files.

Good work yesterday; we built a proof of concept that have many of the features I was considering.
There are several long standing bugs that must be fixed:
- Replace the slider entirely with a progress count text at the bottom right (ex: "1/521")
  and move the top right container to the bottom panel, to the left.
- Update the book progress on each page flip as to avoid any possible bugs that arise when transitioning to different pages.
- I can still see overflow from previous pages. It looks like pagination has a bug, such that when flipping to random pages
  or pages that are really far off (when using the outline page for example), the end of the previous page can be seen,
  and the current page is offset to the right.
- Again, flipping from one chapter to the next sometimes doesn't work, and I remain stuck on the same page regardless of whether
  I swipe right or left.
- bookContent.ts is very hard to read; make it less dense, add more explanatory comments and simplify as much as possible.
  If you're going to embed some html into the epub at least make it legible so I can figure out what you've done, instead of minifying it.
- Yesterday you gave up on pdf support because all the libraries you tried relied on native components that won't
  work with expo go for testing. However, have you considered using webview + pdf.js? I know it would require you to implement
  pinching, zooming, scrolling, page navigation and getting the document outline yourself, but I think it might work. Try it
  and if it doesn't work tell me.

There are several new items that I want to add:
- Animations are very important: when opening a book, flipping a page, etc, there should be an animation instead of a sudden
  change in the UI that isn't very user friendly.
- The settings page should have the following functionality:
  - Change the book text (on epub only) -> add a slider going from the minimum allowed font to the largest allowed font. Use discretion
    to determine what that range should be and pick a good default.
  - Add a carousel picker for choosing the theme for the page viwer (again this is only intended to work for epub). Start with the
    default white on black, black on white, sepia, and solarized light/dark. The actual app theme should be synched to the device.
    More details styling instructions will come later, so just choose a generic light/dark theme for the whole app that works well.
  - Add a slider for controlling the page viewer brightness.
