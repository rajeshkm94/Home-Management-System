// tsc does not copy SQL; mirror src/modules/*/migrations into dist/modules/*/migrations.
import { cpSync, existsSync, readdirSync } from 'node:fs';
const src = 'src/modules';
for (const d of readdirSync(src, { withFileTypes: true })) {
  const m = `${src}/${d.name}/migrations`;
  if (d.isDirectory() && existsSync(m)) cpSync(m, `dist/modules/${d.name}/migrations`, { recursive: true });
}
