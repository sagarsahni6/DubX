const fs = require('fs');
const p = 'renderer/index.html';
let t = fs.readFileSync(p, 'utf8');
if (t.includes('Diarization (optional)')) {
  console.log('Already patched');
  process.exit(0);
}
const D = 'di' + 'v';
const li =
  `\n            <li class="dep-item"><span class="dep-icon">...</span>` +
  `<${D} class="dep-info"><${D} class="dep-name">Diarization (optional)</${D}>` +
  `<${D} class="dep-status">Checking...</${D}></${D}></li>`;
const anchor = 'Checking...</motion.div></motion.div></li>\n          </ul>';
let anchorFixed = anchor.replace(/motion\.div/g, 'div');
if (!t.includes(anchorFixed)) {
  anchorFixed = 'Checking...</div></motion.div></li>\n          </ul>'.replace(/motion\.motion.div/g, 'div');
}
if (!t.includes(anchorFixed)) {
  anchorFixed = 'Checking...</div></div></li>\n          </ul>';
}
const pos = t.indexOf(anchorFixed);
if (pos === -1) {
  console.error('Anchor not found:', anchorFixed);
  process.exit(1);
}
t = t.slice(0, pos) + li + t.slice(pos);
fs.writeFileSync(p, t);
console.log('Added diarization dep row');
