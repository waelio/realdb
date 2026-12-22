import fs from 'node:fs'
import path from 'node:path'

const esmDir = path.resolve('lib/esm')

function walk(dir) {
  const entries = fs.readdirSync(dir, { withFileTypes: true })
  const files = []
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      files.push(...walk(fullPath))
    } else if (entry.isFile() && entry.name.endsWith('.js')) {
      files.push(fullPath)
    }
  }
  return files
}

function rewriteSpecifier(fileDir, specifier) {
  if (!specifier.startsWith('./') && !specifier.startsWith('../')) {
    return specifier
  }
  if (specifier.endsWith('.js') || specifier.endsWith('.mjs') || specifier.endsWith('.json')) {
    return specifier
  }
  const asDirIndex = path.join(fileDir, specifier, 'index.js')
  if (fs.existsSync(asDirIndex)) {
    return `${specifier}/index.js`
  }
  return `${specifier}.js`
}

for (const file of walk(esmDir)) {
  const dir = path.dirname(file)
  const original = fs.readFileSync(file, 'utf8')
  const updated = original.replace(
    /(\b(?:import|export)\b[^'"\n]*?\bfrom\s*)(['"])(\.\.?\/[^'"]+)\2/g,
    (_match, prefix, quote, specifier) => `${prefix}${quote}${rewriteSpecifier(dir, specifier)}${quote}`
  )
  if (updated !== original) {
    fs.writeFileSync(file, updated, 'utf8')
  }
}

fs.writeFileSync(
  path.join(esmDir, 'package.json'),
  `${JSON.stringify({ type: 'module' }, null, 2)}\n`,
  'utf8'
)
