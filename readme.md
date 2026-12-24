## Run in Expo Go

```sh
npm install
npm start
```

EPUB and MOBI books can be read in Expo Go. PDF preview is currently unavailable:
the PDF.js WebView integration conflicts with Expo's React Native URL polyfill.

The app follows the Android device's light or dark appearance. EPUB reader font
size, page theme, and brightness can be changed from Reader settings; brightness
is also available for PDFs.
