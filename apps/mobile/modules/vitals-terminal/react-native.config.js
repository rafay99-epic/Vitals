// Android only: the native terminal has no iOS side (iPhone uses the text session).
module.exports = { dependency: { platforms: { ios: null, android: {} } } };
