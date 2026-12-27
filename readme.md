# Page

Ebook reader app built with React Native that supports epub, mobi and pdf files.
Load books from select directories and read them in a simple reader interface.

<table>
  <tr>
    <td align="center">
      <img src="screenshots/home-screen.jpg" alt="Home screen" width="260" />
    </td>
    <td align="center">
      <img src="screenshots/reader-screen.jpg" alt="Reader screen" width="260" />
    </td>
  </tr>
</table>

To run development builds:
```bash
npm install && npm expo start
```

To build for Android:
```bash
npx expo prebuild --clean
cd android && ./gradlew assembleRelease
```

Licensed under MIT.