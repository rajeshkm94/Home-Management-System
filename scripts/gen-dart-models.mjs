#!/usr/bin/env node
// Generates the Android app's typed API layer from docs/openapi.json:
//   apps/mobile/lib/api/models.g.dart  (model classes + ApiPaths)
// Usage: node scripts/gen-dart-models.mjs [--check]
//   --check: exit 1 if the generated file is not up to date (run it after an API change, so app and server never drift).
// Only the endpoints the app uses are listed below. If one is renamed or removed on the server, generation fails.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const spec = JSON.parse(fs.readFileSync(path.join(root, 'docs/openapi.json'), 'utf8'));
const outFile = path.join(root, 'apps/mobile/lib/api/models.g.dart');

/** [pathName, method, url, models]: models = { resp?: ClassName, item?: ClassName (array response), body?: ClassName } */
const ENDPOINTS = [
  ['health', 'get', '/api/v1/health', {}],
  ['authToken', 'post', '/api/v1/auth/token', { resp: 'TokenResponse' }],
  ['authRefresh', 'post', '/api/v1/auth/token/refresh', { resp: 'TokenResponse' }],
  ['authLogout', 'post', '/api/v1/auth/logout', {}],
  ['authMe', 'get', '/api/v1/auth/me', { resp: 'User' }],
  ['clientConfig', 'get', '/api/v1/auth/client-config', { resp: 'ClientConfig' }],
  ['devices', 'get', '/api/v1/auth/devices', { item: 'Device' }],
  ['device', 'delete', '/api/v1/auth/devices/{id}', {}],
  ['dashboard', 'get', '/api/v1/dashboard/summary', { resp: 'DashboardSummary' }],
  ['people', 'get', '/api/v1/people', { item: 'Person' }],
  ['categories', 'get', '/api/v1/categories', { item: 'Category' }],
  ['attachments', 'post', '/api/v1/attachments', { resp: 'Attachment' }],
  ['attachmentList', 'get', '/api/v1/attachments', { item: 'Attachment' }],
  ['attachmentDownload', 'get', '/api/v1/attachments/{id}/download', {}],
  ['reminders', 'get', '/api/v1/reminders', { item: 'Reminder' }],
  ['reminderDone', 'post', '/api/v1/reminders/{id}/done', { resp: 'Reminder' }],
  ['reminderSnooze', 'post', '/api/v1/reminders/{id}/snooze', { resp: 'Reminder', body: 'SnoozeInput' }],
  ['expenses', 'get', '/api/v1/expenses/', { resp: 'ExpensePage' }],
  ['expenseCreate', 'post', '/api/v1/expenses/', { resp: 'Expense', body: 'ExpenseInput' }],
  ['expense', 'delete', '/api/v1/expenses/{id}', {}],
  ['expenseMonth', 'get', '/api/v1/expenses/report/month', { resp: 'MonthReport' }],
  ['billScans', 'post', '/api/v1/bills/scans', { resp: 'BillScan' }],
  ['billScan', 'get', '/api/v1/bills/scans/{id}', { resp: 'BillScan' }],
  ['bills', 'get', '/api/v1/bills/items', { item: 'Bill' }],
  ['billCreate', 'post', '/api/v1/bills/items', { resp: 'Bill', body: 'BillInput' }],
  ['billPay', 'post', '/api/v1/bills/items/{id}/pay', { resp: 'Bill' }],
  ['documentCreate', 'post', '/api/v1/documents/', { resp: 'Document', body: 'DocumentInput' }],
  ['documents', 'get', '/api/v1/documents/', { item: 'Document' }],
  ['occurrences', 'get', '/api/v1/events/occurrences', { item: 'Occurrence' }],
  ['assets', 'get', '/api/v1/assets/items', { item: 'Asset' }],
  ['asset', 'get', '/api/v1/assets/items/{id}', { resp: 'Asset' }],
];

/** Names for nested objects; default is Parent + PropName. */
const NESTED = {
  'ExpensePage.items': 'Expense',
  'DashboardSummary.widgets': 'DashboardWidget',
  'DashboardWidget.items': 'DashboardItem',
  'MonthReport.categories': 'MonthReportCategory',
  'BillScan.parsed': 'BillScanParsed',
  'TokenResponse.user': 'User',
  'User.notificationPrefs': 'NotificationPrefs',
  'ClientConfig.ntfy': 'NtfyConfig',
  'Person.contacts': 'PersonContact',
};

// "number" in the spec carries no int/double distinction (zod z.number()); ids, paise and counts are integers.
const INT_NAME = /^(id|.*Id|.*By|.*Paise|.*Count|count|size|total|years|expiresIn|.*Minutes|.*Bytes|.*Days.*|sortOrder)$/;

const classes = new Map();   // name -> { schema, src }
const cap = (s) => s[0].toUpperCase() + s.slice(1);
const DART_RESERVED = new Set(['default', 'class', 'new', 'is', 'in', 'enum', 'switch', 'case']);
const fieldName = (k) => (DART_RESERVED.has(k) ? `${k}_` : k);
/** A value inside a single-quoted Dart string. */
const dartStr = (v) => String(v).replace(/[\\'$]/g, '\\$&');
const norm = (s) => JSON.stringify(s, (k, v) => (['pattern', 'description', 'minimum', 'maximum', 'minLength', 'maxLength', 'format', 'default', 'exclusiveMinimum'].includes(k) ? undefined : v));

function typeOf(schema, owner, prop, isItem = false) {
  if (schema.anyOf) return { t: 'Object', from: (e) => e, to: (e) => e };
  switch (schema.type) {
    case 'string': return { t: 'String', from: (e) => `${e} as String`, to: (e) => e };
    case 'boolean': return { t: 'bool', from: (e) => `${e} as bool`, to: (e) => e };
    case 'integer': return { t: 'int', from: (e) => `(${e} as num).toInt()`, to: (e) => e };
    case 'number': return INT_NAME.test(prop)
      ? { t: 'int', from: (e) => `(${e} as num).toInt()`, to: (e) => e }
      : { t: 'double', from: (e) => `(${e} as num).toDouble()`, to: (e) => e };
    case 'array': {
      // items of an array get a singular class name (Document.attachments -> DocumentAttachment)
      const it = typeOf(schema.items ?? {}, owner, prop, true);
      return { t: `List<${it.t}>`, from: (e) => `(${e} as List).map((x) => ${it.from('x')}).toList()`, to: (e) => (it.isClass ? `${e}.map((x) => x.toJson()).toList()` : e) };
    }
    case 'object': {
      if (!schema.properties) return { t: 'Map<String, dynamic>', from: (e) => `Map<String, dynamic>.from(${e} as Map)`, to: (e) => e };
      const name = NESTED[`${owner}.${prop}`] ?? `${owner}${cap(isItem ? prop.replace(/s$/, '') : prop)}`;
      emitClass(name, schema, false);
      return { t: name, isClass: true, from: (e) => `${name}.fromJson(${e} as Map<String, dynamic>)`, to: (e) => `${e}.toJson()` };
    }
    default: return { t: 'Object', from: (e) => e, to: (e) => e };
  }
}

function emitClass(name, schema, isBody) {
  if (classes.has(name)) {
    if (norm(classes.get(name).schema) !== norm(schema)) throw new Error(`Model ${name} is used for two different schemas; give one a NESTED name`);
    return;
  }
  classes.set(name, { schema, src: '' });
  const req = new Set(schema.required ?? []);
  const fields = Object.entries(schema.properties ?? {}).map(([k, s]) => {
    const ty = typeOf(s, name, k);
    // Body fields that are optional (or have a server default) are left out of the JSON when null.
    const nullable = s.nullable || !req.has(k) || (isBody && s.default !== undefined);
    return { k, f: fieldName(k), s, ty, nullable, enumValues: s.enum ?? s.items?.enum };
  });
  const L = [];
  L.push(`class ${name} {`);
  L.push(`  const ${name}({${fields.map((x) => `${x.nullable ? '' : 'required '}this.${x.f}`).join(', ')}});`);
  for (const x of fields) {
    if (x.s.description) L.push(`  /// ${x.s.description.replace(/\s*\n\s*/g, ' ')}`);   // one line: a newline would end the comment
    L.push(`  final ${x.ty.t}${x.nullable ? '?' : ''} ${x.f};`);
  }
  for (const x of fields.filter((x) => x.enumValues)) {
    L.push(`  static const ${x.f}Values = <String>[${x.enumValues.map((v) => `'${dartStr(v)}'`).join(', ')}];`);
  }
  L.push('');
  L.push(`  factory ${name}.fromJson(Map<String, dynamic> j) => ${name}(`);
  for (const x of fields) {
    const e = `j['${x.k}']`;
    L.push(`        ${x.f}: ${x.nullable && x.ty.t !== 'Object' ? `${e} == null ? null : ` : ''}${x.ty.from(e)},`);
  }
  L.push('      );');
  L.push('');
  L.push('  Map<String, dynamic> toJson() => {');
  for (const x of fields) {
    const conv = x.ty.to(x.nullable && x.ty.isClass ? `${x.f}!` : x.f);
    const convN = x.nullable && (x.ty.isClass || conv !== x.f) ? conv.replace(`${x.f}.`, `${x.f}!.`) : conv;
    if (x.nullable) L.push(`        if (${x.f} != null) '${x.k}': ${convN},`);
    else L.push(`        '${x.k}': ${conv},`);
  }
  L.push('      };');
  L.push('}');
  classes.get(name).src = L.join('\n');
}

const paths = [];
for (const [pname, method, url, models] of ENDPOINTS) {
  const op = spec.paths[url]?.[method];
  if (!op) throw new Error(`docs/openapi.json has no ${method.toUpperCase()} ${url} (used by the Android app)`);
  const ok = op.responses?.['200'] ?? op.responses?.['201'];
  const resp = ok?.content?.['application/json']?.schema;
  if (models.resp) {
    if (resp?.type !== 'object') throw new Error(`${method} ${url}: expected an object response for ${models.resp}`);
    emitClass(models.resp, resp, false);
  }
  if (models.item) {
    if (resp?.type !== 'array') throw new Error(`${method} ${url}: expected an array response for ${models.item}`);
    emitClass(models.item, resp.items, false);
  }
  if (models.body) {
    const body = op.requestBody?.content?.['application/json']?.schema;
    if (!body) throw new Error(`${method} ${url}: no JSON request body for ${models.body}`);
    emitClass(models.body, body, true);
  }
  const params = [...url.matchAll(/\{(\w+)\}/g)].map((m) => m[1]);
  if (params.length) {
    const dartUrl = url.replace(/\{(\w+)\}/g, (_, p) => `$${p}`);
    paths.push(`  static String ${pname}(${params.map((p) => `Object ${p}`).join(', ')}) => '${dartUrl}';`);
  } else if (!paths.some((l) => l.includes(` ${pname} =`))) {
    paths.push(`  static const ${pname} = '${url}';`);
  }
}

const out = [
  '// GENERATED by scripts/gen-dart-models.mjs from docs/openapi.json. Do not edit by hand.',
  `// API version ${spec.info?.version ?? '?'}. Regenerate: node scripts/gen-dart-models.mjs`,
  '// ignore_for_file: prefer_const_constructors, unnecessary_cast',
  '',
  '/// Every server endpoint the app calls (checked against the OpenAPI spec at generation time).',
  'abstract final class ApiPaths {',
  ...paths,
  '}',
  '',
  ...[...classes.values()].map((c) => c.src + '\n'),
].join('\n');

if (process.argv.includes('--check')) {
  // Line endings do not count: a Windows checkout may have turned them into CRLF.
  const cur = fs.existsSync(outFile) ? fs.readFileSync(outFile, 'utf8').replace(/\r\n/g, '\n') : '';
  if (cur !== out) {
    console.error('apps/mobile/lib/api/models.g.dart is out of date with docs/openapi.json. Run: node scripts/gen-dart-models.mjs');
    process.exit(1);
  }
  console.log(`models.g.dart up to date (${classes.size} models, ${paths.length} paths)`);
} else {
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.writeFileSync(outFile, out);
  console.log(`wrote ${path.relative(root, outFile)} (${classes.size} models, ${paths.length} paths)`);
}
