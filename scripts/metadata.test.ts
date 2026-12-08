import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import ts from 'typescript'
import { withoutTitleBrand } from '../src/lib/metadata-title.ts'

const brand = 'Absolute Pest Services'
const appDir = path.join(process.cwd(), 'app')
const pages = readdirSync(appDir, { recursive: true, encoding: 'utf8' })
  .filter((file) => file.endsWith('page.tsx'))
  .filter((file) => !/^(admin|field|portal)\//.test(file))

test('page search titles leave branding to the root template', () => {
  assert.match(readFileSync('app/layout.tsx', 'utf8'), /template: `%s \| \$\{BUSINESS_NAME\}`/)
  for (const file of pages) {
    const source = ts.createSourceFile(file, readFileSync(path.join(appDir, file), 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
    const checkTitle = (object: ts.ObjectLiteralExpression) => {
      const title = object.properties.find((node) => (ts.isPropertyAssignment(node) || ts.isShorthandPropertyAssignment(node)) && node.name.getText(source) === 'title')
      if (!title || (!ts.isPropertyAssignment(title) && !ts.isShorthandPropertyAssignment(title))) return
      const value = ts.isShorthandPropertyAssignment(title) ? title.name : title.initializer
      // Also inspect the local title constant used by service-area metadata.
      let expression: ts.Expression | undefined = value
      if (ts.isIdentifier(value)) {
        expression = undefined
        const findTitle = (node: ts.Node) => {
          if (ts.isVariableDeclaration(node) && node.name.getText(source) === value.text) expression = node.initializer
          ts.forEachChild(node, findTitle)
        }
        findTitle(source)
      }
      if (expression) assert.doesNotMatch(expression.getText(source), /Absolute Pest Services|\bAPS\b/, file)
    }
    for (const statement of source.statements) {
      if (ts.isVariableStatement(statement)) {
        for (const declaration of statement.declarationList.declarations) {
          if (declaration.name.getText(source) === 'metadata' && declaration.initializer && ts.isObjectLiteralExpression(declaration.initializer)) {
            checkTitle(declaration.initializer)
          }
        }
      }
      if (ts.isFunctionDeclaration(statement) && statement.name?.text === 'generateMetadata') {
        const visit = (node: ts.Node) => {
          if (ts.isReturnStatement(node) && node.expression && ts.isObjectLiteralExpression(node.expression)) checkTitle(node.expression)
          ts.forEachChild(node, visit)
        }
        visit(statement)
      }
    }
  }
})

test('stored blog titles lose legacy brand suffixes but retain subject text', () => {
  for (const title of [
    'Termite Guide | Absolute Pest Services',
    'Termite Guide | Absolute Pest Services PA & DE',
    'Termite Guide — Absolute Pest Services',
    'Termite Guide | APS',
    'Termite Guide | Absolute Pest Services | Absolute Pest Services',
    'Termite Guide',
  ]) assert.equal(withoutTitleBrand(title), 'Termite Guide')
  assert.equal(withoutTitleBrand('PA & DE | Protect Your Home | APS'), 'PA & DE | Protect Your Home')
  assert.equal(withoutTitleBrand('Absolute Pest Services explains termites'), 'Absolute Pest Services explains termites')
})

test('explicit social and schema image URLs no longer reference missing assets', () => {
  for (const file of pages) {
    assert.doesNotMatch(readFileSync(path.join(appDir, file), 'utf8'), /\/og-image\.(png|jpg)/, file)
  }
})

// Run against a running preview: METADATA_TEST_BASE_URL=https://... npm run test:metadata
const baseUrl = process.env.METADATA_TEST_BASE_URL
test('rendered search, social and schema metadata', { skip: !baseUrl, timeout: 240_000 }, async (t) => {
  const paths = [
    '/about', '/contact', '/pest-control', '/bat-removal', '/bed-bug-treatment',
    '/carpenter-bee-treatment', '/carpenter-bee-control', '/carpenter-bees',
    '/wildlife-control', '/wasp-removal', '/termite-treatment', '/bed-bugs',
    '/rodents', '/termites', '/wildlife', '/privacy-policy', '/request-service',
    '/summer-pest-special', '/blog', '/blog/carpenter-bee-season-pa-de',
    '/service-areas', '/service-areas/chester-county-pa',
    '/wildlife-control/west-grove-pa', '/termite-treatment/hockessin-de',
    '/city-services/wildlife-control-west-grove-pa',
  ]
  const meta = (html: string, name: string) =>
    html.match(new RegExp(`<meta (?:name|property)="${name}" content="([^"]*)"`))?.[1]
  for (const route of paths) {
    await t.test(route, async () => {
      const response = await fetch(new URL(route, baseUrl), { headers: { 'User-Agent': 'Twitterbot/1.0' } })
      assert.equal(response.status, 200)
      const html = await response.text()
      const title = html.match(/<title>(.*?)<\/title>/)?.[1]
      assert.ok(title, 'search title exists')
      assert.equal(title.split(brand).length - 1, 1, title)
      assert.ok(title.endsWith(` | ${brand}`), title)
      assert.ok(meta(html, 'description'), 'description exists')
      if (route === '/service-areas') {
        assert.match(title, /Service Areas in PA &amp; DE/)
        assert.match(meta(html, 'description')!, /counties and cities/)
        assert.match(meta(html, 'og:title')!, /Service Areas/)
        assert.match(meta(html, 'og:image')!, /\/opengraph-image(?:\?|$)/)
        assert.equal(meta(html, 'og:url'), 'https://absolutepestservices.com/service-areas')
        assert.match(html, /<link rel="canonical" href="https:\/\/absolutepestservices.com\/service-areas"/)
        assert.match(html, /Find Your Community/)
      }
      if (['/bat-removal', '/wasp-removal', '/termite-treatment', '/wildlife-control'].includes(route)) {
        assert.match(meta(html, 'og:image')!, /\/opengraph-image(?:\?|$)/)
        assert.match(meta(html, 'twitter:image')!, /\/opengraph-image(?:\?|$)/)
      }
      if (route === '/wildlife-control/west-grove-pa') {
        assert.match(html, /"image":"https:\/\/absolutepestservices.com\/opengraph-image"/)
      }
    })
  }
  await t.test('generated social image is a reachable 1200×630 PNG', async () => {
    const response = await fetch(new URL('/opengraph-image', baseUrl))
    assert.equal(response.status, 200)
    assert.match(response.headers.get('content-type')!, /image\/png/)
    const bytes = Buffer.from(await response.arrayBuffer())
    assert.equal(bytes.subarray(1, 4).toString(), 'PNG')
    assert.equal(bytes.readUInt32BE(16), 1200)
    assert.equal(bytes.readUInt32BE(20), 630)
  })
})
