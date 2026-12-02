const proj4 = require('proj4')
const { projDefinition, latLonConverter } = require('../../../visualization/ui/public/src/raster/projections.js')

const load = async () => proj4

describe('projDefinition', () => {
    test('knows the US Albers, Oregon Lambert and Web Mercator codes', () => {
        for (const code of [5070, 5071, 5072, 3310, 2992, 2994, 3857]) expect(projDefinition(code)).toMatch(/^\+proj=/)
    })

    test('generates UTM zones', () => {
        expect(projDefinition(32610)).toBe('+proj=utm +zone=10 +datum=WGS84 +units=m +no_defs')
        expect(projDefinition(32755)).toContain('+zone=55 +south')
        expect(projDefinition(26910)).toBe('+proj=utm +zone=10 +datum=NAD83 +units=m +no_defs')
    })

    test('returns null for codes it does not know', () => {
        expect(projDefinition(9999)).toBeNull()
        expect(projDefinition(null)).toBeNull()
    })
})

describe('latLonConverter', () => {
    test('maps the Conus Albers origin to its defining latitude and longitude', async () => {
        const toLatLon = await latLonConverter({ epsg: 5070, geographic: false }, load)
        const { lat, lon } = toLatLon(0, 0)

        expect(lat).toBeCloseTo(23, 6)
        expect(lon).toBeCloseTo(-96, 6)
    })

    test('maps a UTM zone 10 false easting onto its central meridian', async () => {
        const toLatLon = await latLonConverter({ epsg: 32610, geographic: false }, load)
        const { lat, lon } = toLatLon(500000, 0)

        expect(lat).toBeCloseTo(0, 6)
        expect(lon).toBeCloseTo(-123, 6)
    })

    test('passes geographic coordinates through', async () => {
        const toLatLon = await latLonConverter({ epsg: 4326, geographic: true }, load)

        expect(toLatLon(-120, 45)).toEqual({ lat: 45, lon: -120 })
    })

    test('returns null without georeferencing or for unknown codes', async () => {
        const neverLoad = jest.fn()

        expect(await latLonConverter(null, neverLoad)).toBeNull()
        expect(await latLonConverter({ epsg: 9999, geographic: false }, neverLoad)).toBeNull()
        expect(neverLoad).not.toHaveBeenCalled()
    })
})
