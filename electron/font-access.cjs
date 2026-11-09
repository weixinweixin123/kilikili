function allowLocalFonts(contents, mainContents, details, appUrl) {
  return Boolean(contents && contents === mainContents && !contents.isDestroyed() &&
    contents.getURL() === appUrl && details?.isMainFrame === true && details.requestingUrl === appUrl);
}

module.exports = { allowLocalFonts };
