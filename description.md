# Page

Page is an ebook reader app that operates entirely locally on Android devices.
Readera has this very weird caching bug where deleted or moved files will continue
to be listed, which is frustrating. Alternatives either have awful user interfaces,
have ads or require a subscription. Page will be fast, simple to navigate and a
distraction free environment to read epub, mobi or pdf files.

Feature spec:
- Setup page that opens until a book folder is selected.
  Select a folder on the device's filesystem that the app will read from. Store this
  folder path in app cache. Show a centered UI component that contains the follow:
  "Where are your books stored?" at the top and a button to select from the filesystem
  immediately below. When the user selects a folder immediately transition to the main
  book page. The selected folder in question may be changed in the settings page.

- Main page that shows tiles in a grid.
  Tiles contain a book's cover image (choose a random solid cover in the case where
  there is no background), title and completion percentage. Swipping upwards on an
  individual tile should open a confirmation modal from the bottom to delete the file
  associated to the book tile. Touching a tile should open the book reader page for that
  specific book. The tile grid should scroll when needed.
  At the top of the page there should be a title "Books" and a settings icon at the far right.
  Touching the settings icon should open the settings page.

- The book reader that contains the ebook reader view.
  The actual book page should be full screen, and the controls should initially be shown.
  The controls are in two parts: the top header and the bottom header. The top header should
  contain a back button (using the back arrow icon) at the top leftmost, and the book title
  at the top center, and a container containing an outline and settings icon at the top
  rightmost. The bottom header should contain a slider where the current page number is on the
  left of it and the number of pages in the book (either due to the epub rendering or actual
  pdf pages) is on the right. Sliding the slider should serves as a progress measure and a
  way to quickly flip to a specific page.

  Clicking the outline icon should open a page that replaces the book page. The outline page
  should contain a tree of buttons that corresponds to the book outline; clicking a button
  should close the outline page to reveal the book page and should turn to the selected page.

  Clicking the settings icon should open a settings page that replaces the book page. Details
  for what the settings page will contain will come later; leave it empty for now.

  Add the following functionality:
  - Prevent the screen from closing; it's very annoying to have to tap the screen constantly
    to prevent the phone from turning off.
  - Tapping the center of the view should show the viewer controls, not flip the page.
  - Tapping the bottom left or swiping to the left should flip the page left.
  - Tapping the bottom right or swiping to the right should flip the page right.
  - When opening pdf or mobi files, allow for zooming into the page. If that is the case,
    add a "lock" icon to the rightmost container. Clicking that icon should enable
    or disable zooming or panning of the page.

Appearance
- Specific styling details will come later; just use a default colorscheme and component
  styling that looks modern and clean, if not a little generic.
