// The editor pages must hand the edit token to the visualization editor iframe,
// or an owner's saves get 401 from visual-ui.
const fs = require('fs')
const path = require('path')
const Handlebars = require('handlebars')

const viewsDir = path.join(__dirname, '../../../main/ui/views')

function render(view, data) {
    const hbs = Handlebars.create()
    // Partials and helpers are not under test; stub any the page uses.
    hbs.registerHelper('helperMissing', () => '')
    const partialsDir = path.join(viewsDir, 'partials')
    for (const name of fs.readdirSync(partialsDir)) {
        hbs.registerPartial(path.basename(name, '.handlebars'), '')
    }
    return hbs.compile(fs.readFileSync(path.join(viewsDir, view), 'utf8'))(data)
}

describe('editor iframes carry the edit token', () => {
    test('the visualization page', () => {
        const html = render('visualization.handlebars', { visualURL: 'http://v', id: 42, editToken: 'a.b.c' })
        expect(html).toContain('src="http://v/42?editor=true&editToken=a.b.c"')
    })

    test('the question editor', () => {
        const html = render('editquestion.handlebars', { visualURL: 'http://v', visualizationContentId: 42, editToken: 'a.b.c' })
        expect(html).toContain('src="http://v/42?editor=true&editToken=a.b.c"')
    })
})
