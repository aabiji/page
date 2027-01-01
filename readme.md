# Page

Ebook reader app built with React Native that supports epub and pdf files.
Load books from select directories and read them in a simple reader interface.

<table>
  <tr>
    <td align="center">
      <img src="assets/home-screenshot.jpg" alt="Home screen" width="260" />
    </td>
    <td align="center">
      <img src="assets/reader-screenshot.jpg" alt="Reader screen" width="260" />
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