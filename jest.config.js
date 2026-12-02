module.exports = {
    setupFilesAfterEnv: ['./jest.setup.js'],
    // geotiff and some of its dependencies ship only ES modules, which Jest's
    // CommonJS runtime cannot load untransformed, so babel-jest compiles them.
    transformIgnorePatterns: [
        '/node_modules/(?!(geotiff|quick-lru|web-worker|zstddec|xml-utils|lerc|@petamoriken/float16)/)'
    ],
    // Jest's default transform skips .mjs. Browser modules that main/ui/server.js also imports
    // (questionTypes.mjs and its helpers) must be .mjs to load on Node 18, so transform them too.
    transform: {
        '^.+\\.m?[jt]sx?$': 'babel-jest'
    }
}
