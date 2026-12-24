# Page

Page is an Android-first, local ebook library built with Expo and React Native.

## Start the app

1. Install Node.js 22.13 or newer and npm.
2. Run `npm install`.
3. Run `npm run android` to start Expo and open the Android app, or `npm start` to choose a target from Expo.

The first launch asks you to select a folder using Android's system folder picker. Page lists EPUB, MOBI, and PDF files directly from that folder; choose a book to open the initial reader interface.

The current reader screen is a UI prototype: it includes navigation controls, a progress slider, and screen-awake behavior, but the sample page is not yet rendered from the selected file. Book-format rendering and metadata/outline extraction remain to be connected.
