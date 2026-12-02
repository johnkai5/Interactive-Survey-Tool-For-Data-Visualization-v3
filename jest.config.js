module.exports = {
    setupFilesAfterEnv: ['./jest.setup.js'],
    // geotiff and some of its dependencies ship only ES modules, which Jest's
    // CommonJS runtime cannot load untransformed, so babel-jest compiles them.
    transformIgnorePatterns: [
        '/node_modules/(?!(geotiff|quick-lru|web-worker|zstddec|xml-utils|lerc|@petamoriken/float16)/)'
    ]
}
