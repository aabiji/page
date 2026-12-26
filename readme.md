## Run

```sh
npm install
npm start
```

EPUB and MOBI books can be read in Expo Go. PDF books use the native
`@kishannareshpal/expo-pdf` viewer and require an installed development build
(for Android, run `npx expo run:android`); native PDF modules are not included
in Expo Go. PDFs scroll vertically; the reader progress slider jumps between
pages, and library tiles preview each PDF's first page.

Reflowable-book settings include page themes, publisher or reader-selected
typography, font size, line spacing, and brightness. PDF settings include
brightness. EPUB rendering preserves publisher stylesheets and embedded fonts,
with reader settings available as overrides. PDF bookmarks appear in the
reader outline when the document provides them; otherwise the outline explains
that none are available. Library tiles preview the first page of each PDF.
Text selection uses Android's native selection controls.
