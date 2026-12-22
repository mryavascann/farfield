import { writePage } from './lib/page';

const bytes = await writePage('src/recipient', 'dist/recipient.html');
console.log(`dist/recipient.html: ${bytes} bytes`);
