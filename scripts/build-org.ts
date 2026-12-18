import { writePage } from './lib/page';

const bytes = await writePage('src/org', 'dist/org.html');
console.log(`dist/org.html: ${bytes} bytes`);
