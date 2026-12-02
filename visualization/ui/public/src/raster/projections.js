// Converts projected TIFF coordinates to latitude/longitude for the hover
// tooltip. proj4 only knows a few projections by itself, so the definitions
// for common US and UTM codes live here; other codes fall back to showing
// projected X/Y with the EPSG code.

const NAD83_ALBERS = '+proj=aea +lat_0=23 +lon_0=-96 +lat_1=29.5 +lat_2=45.5 +x_0=0 +y_0=0'
const OREGON_LAMBERT_FT = '+proj=lcc +lat_0=41.75 +lon_0=-120.5 +lat_1=43 +lat_2=45.5 +x_0=399999.9999984 +y_0=0'

const NAMED = {
    5070: `${NAD83_ALBERS} +datum=NAD83 +units=m +no_defs`, // NAD83 / Conus Albers
    5071: `${NAD83_ALBERS} +ellps=GRS80 +towgs84=0,0,0,0,0,0,0 +units=m +no_defs`, // NAD83(HARN) / Conus Albers
    5072: `${NAD83_ALBERS} +ellps=GRS80 +towgs84=0,0,0,0,0,0,0 +units=m +no_defs`, // NAD83(NSRS2007) / Conus Albers
    3310: '+proj=aea +lat_0=0 +lon_0=-120 +lat_1=34 +lat_2=40.5 +x_0=0 +y_0=-4000000 +datum=NAD83 +units=m +no_defs', // California Albers
    2992: `${OREGON_LAMBERT_FT} +datum=NAD83 +units=ft +no_defs`, // NAD83 / Oregon GIC Lambert (ft)
    2994: `${OREGON_LAMBERT_FT} +ellps=GRS80 +towgs84=0,0,0,0,0,0,0 +units=ft +no_defs`, // NAD83(HARN) / Oregon GIC Lambert (ft)
    3857: '+proj=merc +a=6378137 +b=6378137 +lat_ts=0 +lon_0=0 +x_0=0 +y_0=0 +k=1 +units=m +nadgrids=@null +wktext +no_defs' // Web Mercator
}

/** Returns a proj4 definition for an EPSG code, or null if it is not known here. */
export function projDefinition(epsg) {
    if (NAMED[epsg]) return NAMED[epsg]
    // WGS 84 / UTM zones 1-60, north (326zz) and south (327zz).
    if (epsg >= 32601 && epsg <= 32660) return `+proj=utm +zone=${epsg - 32600} +datum=WGS84 +units=m +no_defs`
    if (epsg >= 32701 && epsg <= 32760) return `+proj=utm +zone=${epsg - 32700} +south +datum=WGS84 +units=m +no_defs`
    // NAD83 / UTM zones 1-23 north (269zz).
    if (epsg >= 26901 && epsg <= 26923) return `+proj=utm +zone=${epsg - 26900} +datum=NAD83 +units=m +no_defs`
    return null
}

let proj4Loading = null

// proj4's browser build is a UMD bundle that defines globalThis.proj4; it is
// only fetched when a projected TIFF is shown.
function loadProj4() {
    proj4Loading = proj4Loading || import('/vendor/proj4/proj4.js').then(() => globalThis.proj4)
    return proj4Loading
}

/**
 * Returns a function from map coordinates to { lat, lon }, or null when the
 * coordinates cannot be converted (no georeferencing, or an unknown code).
 */
export async function latLonConverter(geo, load = loadProj4) {
    if (!geo) return null
    if (geo.geographic) return (x, y) => ({ lat: y, lon: x })
    const definition = projDefinition(geo.epsg)
    if (!definition) return null
    const proj4 = await load()
    const converter = proj4(definition, 'EPSG:4326')
    return (x, y) => {
        const [lon, lat] = converter.forward([x, y])
        return { lat, lon }
    }
}
