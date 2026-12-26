## Run

```sh
npm install
npm start
```

EPUB and MOBI books can be read in Expo Go. PDF books use `react-native-pdf`
and cached first-page thumbnails use `react-native-pdf-thumbnail`; both require
an installed development build (for Android, run `npx expo run:android`).
PDFs scroll vertically and save their last-read page. EPUB chapters are
prepared in serial batches of five to keep scrolling ahead of rendering.

Reflowable-book settings include page themes, publisher or reader-selected
typography, font size, line spacing, and brightness. PDF settings include
brightness. EPUB rendering preserves publisher stylesheets and embedded fonts,
with reader settings available as overrides. PDF bookmarks are shown when
provided by the document. Library tiles cache first-page previews for PDFs and
EPUBs. Text selection uses Android's native selection controls. No package
patches are required.
