const fs = require('fs');
const path = process.argv[2];
if (!path) process.exit(1);
let text = fs.readFileSync(path, 'utf8');
text = text.replace(/<\/?motion\.div>/g, (tag) => tag.replace('motion.', ''));
fs.writeFileSync(path, text);
