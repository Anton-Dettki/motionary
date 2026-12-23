// Curriculum, sample texts and the exercise generator.
(function (root) {
  const Vim = root.Vim || require('./vim.js');

  // ---- sample texts, all written for this trainer ----
  const TEXTS = [
`const shelf = ["fern", "cactus", "ivy"];

function water(plant, amount) {
  if (amount > plant.limit) {
    return "too much water for " + plant.name;
  }
  plant.level = plant.level + amount;
  return plant.level;
}

water(shelf[0], 20);
water(shelf[1], 5);`,
`def brew(beans, grams=18):
    ratio = 16
    water = grams * ratio
    print("Heating", water, "ml of water")

    for step in ["bloom", "pour", "wait"]:
        print("Now:", step)

    return {"beans": beans, "water": water}

cup = brew("house blend")
print(cup["water"])`,
`.ticket {
  display: grid;
  gap: 12px;
  color: #222;
}

.ticket > .seat {
  font-size: 18px;
  padding: 4px (2 * 3px);
  color: tomato;
}

.ticket .stub { color: teal; }`,
`Leave the harbour before seven, while the water is flat.
Keep the red buoy on your left (there are two of them).

The wind usually turns around noon.
When it does, "reef early" is good advice.

Tie up at the long pier, not the short one.
Ask for Marta; she keeps the spare key.`,
`{
  "trip": "night train",
  "from": "Hamburg",
  "stops": ["Berlin", "Prague", "Vienna"],
  "seat": { "car": 7, "window": true },

  "snacks": ["pretzel", "apple"],
  "notes": "bring a book (or two)"
}`,
`type Song = { title: string; seconds: number };

function total(songs: Song[]) {
  let sum = 0;
  for (const song of songs) {
    sum += song.seconds;
  }
  return sum;
}

const list = [{ title: "Low Tide", seconds: 212 }];
console.log("total:", total(list));`,
`fn main() {
    let rooms = vec!["attic", "cellar", "hall"];
    let mut open = 0;

    for room in &rooms {
        if room.len() > 4 {
            open += 1;
        }
    }

    println!("{} of {} rooms open", open, rooms.len());
}`,
`SELECT city, count(id) AS visits
FROM trips
WHERE year = 2024
  AND (kind = 'train' OR kind = 'ferry')
GROUP BY city
ORDER BY visits DESC;

UPDATE trips
SET kind = 'bike'
WHERE city = 'Utrecht';`,
  ].map((t) => t.split('\n'));

  // ---- where an edit makes sense ----
  const W = /\w/;
  const wordStart = (s, c) => W.test(s[c] || '') && !W.test(s[c - 1] || '');
  const inWord = (s, c) => W.test(s[c] || '') && W.test(s[c - 1] || '') && W.test(s[c + 1] || '');
  const longWord = (s, c) => wordStart(s, c) && /^\w{4,}/.test(s.slice(c));
  const text = (s) => s.trim().length > 6;
  const indent = (s) => s.length - s.trimStart().length;
  const lineHead = (s, c) => text(s) && c === indent(s);
  const midWord = (s, c) => wordStart(s, c) && c > indent(s) && s.slice(c).length > 3;
  const inQuotes = (s, c) => { const m = [...s.matchAll(/"[^"]{2,}"/g)].find((x) => c > x.index && c < x.index + x[0].length - 1); return !!m; };
  const inPair = (open, close) => (s, c) => {
    const a = s.lastIndexOf(open, c), b = s.indexOf(close, c);
    return a >= 0 && b > a + 2 && c > a && c < b && !s.slice(a + 1, c).includes(close) && !s.slice(c, b).includes(open);
  };
  const inBlock = (s, c, r, all) => c === indent(s) && text(s) && indent(s) > 0 && /\{$/.test(all[r - 1] || '') && !/[{}]/.test(s);
  const next = (n) => (s, c, r, all) => lineHead(s, c) && Array.from({ length: n }, (_, i) => all[r + i + 1]).every((x) => x && text(x));
  const spareWords = ['quiet', 'seven', 'maple', 'north', 'paper', 'amber'];
  const spare = () => spareWords[Math.floor(Math.random() * spareWords.length)];

  const HJKL = ['h', 'j', 'k', 'l'];
  const WALK = [...HJKL, 'w', 'b', 'e', '0', '^', '$'];
  const MOVE = 'move', EDIT = 'edit';
  const e = (k, say, at) => ({ k, say, at });

  // acts: keys the solver may use to travel. focus: at least one of these must be in the best route.
  const UNITS = [
    { name: 'First steps', lessons: [
      { id: 'hjkl', title: 'Move without arrows', kind: MOVE, acts: HJKL, focus: HJKL, min: 3, max: 9,
        text: ['Your right hand already rests on the four keys you need. <kbd>h</kbd> and <kbd>l</kbd> sit on the outside and go left and right. <kbd>j</kbd> goes down (its hook hangs below the line) and <kbd>k</kbd> goes up.',
          'It feels slow for a day. Then you stop reaching for the arrow keys.'],
        keys: [['h', 'left'], ['j', 'down'], ['k', 'up'], ['l', 'right']] },
      { id: 'modes', title: 'Normal and insert mode', kind: EDIT, acts: [...HJKL], reach: 7,
        text: ['Vim starts in normal mode, where keys are commands. Press <kbd>i</kbd> and keys type text instead. <kbd>Esc</kbd> takes you back.',
          'Make a habit of it: insert a little, press Esc, move on. The cursor block turns into a thin bar while you are inserting.'],
        keys: [['i', 'insert before the cursor'], ['<Esc>', 'back to normal mode']],
        ops: [{ make: () => { const w = spare(); return e(`i${w} <Esc>`, `Type “${w} ” in front of the marked word`, midWord); } }] },
      { id: 'repairs', title: 'Fix a character', kind: EDIT, acts: [...HJKL], reach: 7,
        text: ['Tiny mistakes do not need insert mode. <kbd>x</kbd> removes the character under the cursor. <kbd>r</kbd> swaps it for the next key you press.',
          'If anything goes wrong, <kbd>u</kbd> undoes the last change and <kbd>Ctrl</kbd> <kbd>r</kbd> brings it back.'],
        keys: [['x', 'delete one character'], ['r', 'replace one character'], ['u', 'undo'], ['<C-r>', 'redo']],
        ops: [e('x', 'Delete the marked character', inWord), e('3x', 'Delete three characters, starting at the mark', longWord), e('rz', 'Replace the marked character with z', inWord), e('r-', 'Replace the marked character with a dash', inWord)] },
    ] },
    { name: 'Word by word', lessons: [
      { id: 'words', title: 'Hop between words', kind: MOVE, acts: [...HJKL, 'w', 'b', 'e'], focus: ['w', 'b', 'e'], min: 2, max: 7,
        text: ['<kbd>w</kbd> jumps to the start of the next word, <kbd>b</kbd> goes back to the start of the previous one, and <kbd>e</kbd> lands on the end of a word.',
          'Punctuation counts as its own word, so <code>shelf[0]</code> takes several hops. All three carry on across line ends.'],
        keys: [['w', 'next word start'], ['b', 'previous word start'], ['e', 'word end']] },
      { id: 'counts', title: 'Add a count', kind: MOVE, acts: [...HJKL, 'w', 'b', 'e', '#w', '#b', '#e', '#l', '#h', '#j', '#k'], focus: ['#w', '#b', '#e'], min: 2, max: 5,
        text: ['Put a number in front of a motion to repeat it: <kbd>3</kbd> <kbd>w</kbd> moves three words on.',
          'Counting exactly is hard work beyond four or five. A close guess and one correction is usually quicker.'],
        keys: [['3w', 'three words on'], ['2b', 'two words back'], ['4e', 'end of the fourth word']] },
      { id: 'bigwords', title: 'Jump over punctuation', kind: MOVE, acts: [...HJKL, 'w', 'b', 'e', 'W', 'B', 'E'], focus: ['W', 'B', 'E'], min: 1, max: 5,
        text: ['The capital versions <kbd>W</kbd>, <kbd>B</kbd> and <kbd>E</kbd> only care about spaces. <code>plant.level</code> is three small words but one big one.',
          'Use them to clear dense code quickly, then correct with the small versions.'],
        keys: [['W', 'next start, spaces only'], ['B', 'previous start, spaces only'], ['E', 'next end, spaces only']] },
    ] },
    { name: 'Along the line', lessons: [
      { id: 'edges', title: 'Line start and end', kind: MOVE, acts: [...HJKL, 'w', 'b', 'e', '0', '^', '$'], focus: ['0', '^', '$'], min: 1, max: 5,
        text: ['<kbd>$</kbd> goes to the last character of the line. <kbd>^</kbd> goes to the first one that is not a space, which is where code really begins. <kbd>0</kbd> goes to the very first column.',
          'On a German keyboard <kbd>^</kbd> is a dead key. <kbd>_</kbd> does the same job here and is easier to press.'],
        keys: [['0', 'first column'], ['^', 'first non-space'], ['_', 'first non-space, too'], ['$', 'line end']] },
      { id: 'find', title: 'Find a character', kind: MOVE, acts: [...HJKL, 'f*', 'F*'], focus: ['f', 'F'], min: 2, max: 5, sameLine: true,
        text: ['<kbd>f</kbd> plus a character jumps straight onto the next one in this line. <kbd>F</kbd> searches to the left.',
          'If you land on the wrong one, <kbd>;</kbd> goes to the next hit and <kbd>,</kbd> goes back. Aim for rare characters: brackets, commas, capitals.'],
        keys: [['f', 'forward to a character'], ['F', 'back to a character'], [';', 'repeat'], [',', 'repeat the other way']] },
      { id: 'till', title: 'Stop just before it', kind: MOVE, acts: [...HJKL, 'f*', 'F*', 't*', 'T*'], focus: ['t', 'T'], min: 2, max: 5, sameLine: true,
        text: ['<kbd>t</kbd> works like <kbd>f</kbd> but stops one short: “till” the character. <kbd>T</kbd> does it to the left.',
          'On its own that looks minor. With delete and change it is gold, because the comma or bracket stays put.'],
        keys: [['t', 'till a character, forward'], ['T', 'till a character, back']] },
    ] },
    { name: 'Ways to insert', lessons: [
      { id: 'append', title: 'Append and line ends', kind: EDIT, acts: WALK, reach: 5,
        text: ['<kbd>a</kbd> inserts after the cursor. The capitals skip the trip: <kbd>I</kbd> inserts at the start of the line, <kbd>A</kbd> at the end, from wherever you are.',
          'A missing semicolon is always <kbd>A</kbd> <kbd>;</kbd> <kbd>Esc</kbd>.'],
        keys: [['a', 'insert after the cursor'], ['I', 'insert at line start'], ['A', 'insert at line end']],
        ops: [e('A // ok<Esc>', 'Add “ // ok” at the end of the marked line', (s, c) => lineHead(s, c)), e('I- <Esc>', 'Put “- ” at the start of the marked line', (s, c) => midWord(s, c)), e('as<Esc>', 'Add an s after the marked character', (s, c) => W.test(s[c] || '') && !W.test(s[c + 1] || ''))] },
      { id: 'open', title: 'Open a new line', kind: EDIT, acts: WALK, reach: 4,
        text: ['<kbd>o</kbd> opens an empty line below and starts inserting. <kbd>O</kbd> opens one above. The indent comes along.',
          'You never need to walk to the end of a line just to press Enter.'],
        keys: [['o', 'new line below'], ['O', 'new line above']],
        ops: [{ make: () => { const w = spare(); return e(`o${w}<Esc>`, `Add a line “${w}” below the marked line`, lineHead); } }, { make: () => { const w = spare(); return e(`O${w}<Esc>`, `Add a line “${w}” above the marked line`, lineHead); } }] },
    ] },
    { name: 'Operators', lessons: [
      { id: 'delete', title: 'Delete with a motion', kind: EDIT, acts: WALK, reach: 5,
        text: ['This is the idea that makes Vim click: a verb plus a motion. <kbd>d</kbd> deletes, and the motion says how far. <kbd>d</kbd><kbd>w</kbd> deletes to the next word, <kbd>d</kbd><kbd>$</kbd> to the line end.',
          'Every motion you know now works as a delete. <kbd>D</kbd> is short for <kbd>d</kbd><kbd>$</kbd>.'],
        keys: [['dw', 'delete to next word'], ['de', 'delete to word end'], ['db', 'delete back a word'], ['D', 'delete to line end'], ['dt', 'delete till a character']],
        ops: [e('dw', 'Delete the marked word and its space', (s, c) => midWord(s, c) && /^\w+ +\w/.test(s.slice(c))), e('D', 'Delete from the mark to the line end', midWord), e('2dw', 'Delete two words', (s, c) => midWord(s, c) && /^\w+ +\w+ +\w/.test(s.slice(c))), e('db', 'Delete back to the start of the previous word', (s, c) => midWord(s, c) && /\w $/.test(s.slice(0, c))), e('dt)', 'Delete up to the closing bracket, but keep it', (s, c) => midWord(s, c) && s.indexOf(')', c) > c + 2)] },
      { id: 'change', title: 'Change in one go', kind: EDIT, acts: WALK, reach: 5,
        text: ['<kbd>c</kbd> deletes and drops you into insert mode. <kbd>c</kbd><kbd>w</kbd>, type the new word, <kbd>Esc</kbd>, done.',
          '<kbd>C</kbd> changes the rest of the line, <kbd>c</kbd><kbd>t</kbd> changes up to a character.'],
        keys: [['cw', 'change a word'], ['C', 'change to line end'], ['ct', 'change till a character']],
        ops: [{ make: () => { const w = spare(); return e(`cw${w}<Esc>`, `Change the marked word to “${w}”`, longWord); } }, e('Cdone<Esc>', 'Change the rest of the line to “done”', midWord), e('ct)none<Esc>', 'Change everything up to the closing bracket to “none”', (s, c) => midWord(s, c) && s.indexOf(')', c) > c + 2)] },
      { id: 'lines', title: 'Whole lines', kind: EDIT, acts: ['j', 'k', '#j', '#k'], reach: 4,
        text: ['Double the verb and it takes the whole line: <kbd>d</kbd><kbd>d</kbd> deletes it, <kbd>c</kbd><kbd>c</kbd> empties it for new text and keeps the indent.',
          'Counts work as well. <kbd>3</kbd><kbd>d</kbd><kbd>d</kbd> takes three lines, and so does <kbd>d</kbd><kbd>2</kbd><kbd>j</kbd>.'],
        keys: [['dd', 'delete the line'], ['3dd', 'delete three lines'], ['cc', 'rewrite the line'], ['dj', 'delete this line and the next']],
        ops: [e('dd', 'Delete the marked line', lineHead), e('3dd', 'Delete the marked line and the two below', next(2)), e('dj', 'Delete the marked line and the next one', next(1)), e('ccempty<Esc>', 'Rewrite the marked line as “empty”', lineHead)] },
      { id: 'yank', title: 'Copy and paste', kind: EDIT, acts: ['j', 'k', 'w', 'b'], reach: 5,
        text: ['Vim calls copying “yanking”. <kbd>y</kbd> is a verb like the others: <kbd>y</kbd><kbd>y</kbd> copies a line, <kbd>y</kbd><kbd>w</kbd> a word. <kbd>p</kbd> pastes after the cursor, <kbd>P</kbd> before it.',
          'Deleted text is kept too, so <kbd>d</kbd><kbd>d</kbd><kbd>p</kbd> swaps two lines.'],
        keys: [['yy', 'copy the line'], ['yw', 'copy a word'], ['p', 'paste after'], ['P', 'paste before'], ['ddp', 'swap with the line below']],
        ops: [e('yyp', 'Duplicate the marked line', lineHead), e('ddp', 'Swap the marked line with the one below', next(1)), e('yyjp', 'Copy the marked line to below the next one', next(1)), e('2yyP', 'Duplicate the marked line together with the next one', next(1)), e('ywP', 'Duplicate the marked word', (s, c) => midWord(s, c) && /^\w+ +\w/.test(s.slice(c)))] },
      { id: 'dot', title: 'Repeat with a dot', kind: EDIT, acts: ['j', 'k', 'w', 'b'], reach: 4,
        text: ['<kbd>.</kbd> repeats your last change, text and all. Make an edit once, move, press dot.',
          'That is why small, complete changes pay off: each one becomes a tool you can stamp down again.'],
        keys: [['.', 'repeat the last change']],
        ops: [e('A,<Esc>j.j.', 'Add a comma to the end of this line and the next two', next(2)), e('I# <Esc>j.', 'Comment this line and the next with “# ”', next(1)), e('dw..', 'Delete three words, one at a time', (s, c) => midWord(s, c) && /^\w+ +\w+ +\w+ +\w/.test(s.slice(c)))] },
      { id: 'shape', title: 'Indent, join and case', kind: EDIT, acts: WALK, reach: 4,
        text: ['More verbs, same grammar. <kbd>&gt;</kbd> and <kbd>&lt;</kbd> shift lines, <kbd>g</kbd><kbd>U</kbd> and <kbd>g</kbd><kbd>u</kbd> set upper and lower case.',
          '<kbd>J</kbd> pulls the next line up onto this one, and <kbd>~</kbd> flips the case of one character.'],
        keys: [['>>', 'indent'], ['<<', 'outdent'], ['gUw', 'upper-case a word'], ['~', 'flip case'], ['J', 'join lines']],
        ops: [e('>>', 'Indent the marked line', lineHead), e('<<', 'Outdent the marked line', (s, c) => lineHead(s, c) && c > 1), e('>j', 'Indent this line and the next', next(1)), e('gUw', 'Make the marked word upper case', (s, c) => longWord(s, c) && /^[a-z]+/.test(s.slice(c))), e('J', 'Join the next line onto this one', next(1)), e('~', 'Flip the case of the marked character', wordStart)] },
    ] },
    { name: 'Across the file', lessons: [
      { id: 'relative', title: 'Jump by line distance', kind: MOVE, acts: [...HJKL, '#j', '#k', '^'], focus: ['#j', '#k'], min: 2, max: 4, rel: true, startOfLine: true,
        text: ['The numbers on the left now show the distance from your cursor. Read the number, type it, add <kbd>j</kbd> or <kbd>k</kbd>.',
          'To get this in your own editor, put <code>set number relativenumber</code> in your config.'],
        keys: [['5j', 'five lines down'], ['8k', 'eight lines up']] },
      { id: 'absolute', title: 'Top, bottom, line number', kind: MOVE, acts: ['j', 'k', 'gg', 'G', '#G'], focus: ['gg', 'G', '#G'], min: 1, max: 4, long: true, startOfLine: true,
        text: ['<kbd>g</kbd><kbd>g</kbd> goes to the first line and <kbd>G</kbd> to the last. With a number, <kbd>G</kbd> goes to that line.',
          'When an error says “line 42”, type <kbd>4</kbd><kbd>2</kbd><kbd>G</kbd> and you are there.'],
        keys: [['gg', 'first line'], ['G', 'last line'], ['42G', 'line 42']] },
      { id: 'paragraphs', title: 'Hop by paragraph', kind: MOVE, acts: ['j', 'k', '{', '}', '#{', '#}'], focus: ['{', '}', '#{', '#}'], min: 1, max: 4, long: true, startOfLine: true,
        text: ['<kbd>}</kbd> jumps to the next blank line and <kbd>{</kbd> to the previous one. Code falls into blocks, so this moves you one thought at a time.'],
        keys: [['}', 'next blank line'], ['{', 'previous blank line']] },
      { id: 'scroll', title: 'Scroll by half a screen', kind: MOVE, acts: ['j', 'k', '<C-d>', '<C-u>', 'H', 'M', 'L'], focus: ['<C-d>', '<C-u>', 'H', 'M', 'L'], min: 1, max: 5, long: true, startOfLine: true,
        text: ['<kbd>Ctrl</kbd> <kbd>d</kbd> moves half a screen down and <kbd>Ctrl</kbd> <kbd>u</kbd> half a screen up. <kbd>H</kbd>, <kbd>M</kbd> and <kbd>L</kbd> go to the top, middle and bottom of what you can see.',
          'If the target is not visible, scroll until it is. Afterwards <kbd>z</kbd><kbd>z</kbd> puts the current line in the middle.'],
        keys: [['<C-d>', 'half a screen down'], ['<C-u>', 'half a screen up'], ['H', 'top of screen'], ['M', 'middle'], ['L', 'bottom'], ['zz', 'centre this line']] },
      { id: 'match', title: 'Matching brackets', kind: MOVE, acts: [...HJKL, 'w', 'b', '^', '$', '%'], focus: ['%'], min: 1, max: 5,
        text: ['<kbd>%</kbd> jumps from a bracket to its partner, even many lines away. If you are not on a bracket, it takes the next one in the line.',
          'With a verb it covers everything in between: <kbd>d</kbd><kbd>%</kbd>.'],
        keys: [['%', 'to the matching bracket']] },
    ] },
    { name: 'Search', lessons: [
      { id: 'search', title: 'Search for text', kind: MOVE, acts: ['/*'], focus: ['/'], min: 4, max: 7, long: true,
        text: ['<kbd>/</kbd> starts a search. Type a few letters, press <kbd>Enter</kbd>, and you land on the first hit. <kbd>n</kbd> goes on to the next, <kbd>N</kbd> goes back. <kbd>?</kbd> searches upwards.',
          'Two or three letters are normally enough. It is the quickest way to any spot you can see.'],
        keys: [['/', 'search down'], ['?', 'search up'], ['n', 'next hit'], ['N', 'previous hit']] },
      { id: 'star', title: 'Search this word', kind: MOVE, acts: ['*', '#'], focus: ['*', '#'], min: 1, max: 3, long: true,
        text: ['<kbd>*</kbd> searches for the word under the cursor, so you can walk through every use of a name without typing it. <kbd>#</kbd> does the same upwards.'],
        keys: [['*', 'next use of this word'], ['#', 'previous use of this word']] },
    ] },
    { name: 'Text objects', lessons: [
      { id: 'inner-word', title: 'A word, from anywhere', kind: EDIT, acts: WALK, reach: 5,
        text: ['Text objects name a thing instead of a distance. <kbd>i</kbd><kbd>w</kbd> is the inner word and <kbd>a</kbd><kbd>w</kbd> is the word with its space. They only work after a verb, or in visual mode.',
          'The cursor can be anywhere inside the word. No more walking to its start.'],
        keys: [['diw', 'delete the word'], ['daw', 'delete word and space'], ['ciw', 'change the word'], ['yiw', 'copy the word']],
        ops: [e('daw', 'Delete this word and its space', (s, c) => inWord(s, c) && /^\w+ \w/.test(s.slice(c))), e('diw', 'Delete just this word', inWord), { make: () => { const w = spare(); return e(`ciw${w}<Esc>`, `Change this word to “${w}”`, inWord); } }] },
      { id: 'quotes', title: 'Inside quotes', kind: EDIT, acts: WALK, reach: 5,
        text: ['<kbd>i</kbd><kbd>"</kbd> is everything between the quotes, <kbd>a</kbd><kbd>"</kbd> takes the quotes too. The same works with <kbd>\'</kbd> and <kbd>`</kbd>.',
          'It even works from in front of the string, as long as you are on the same line.'],
        keys: [['ci"', 'change inside quotes'], ['di"', 'delete inside quotes'], ['da"', 'delete with quotes']],
        ops: [{ make: () => { const w = spare(); return e(`ci"${w}<Esc>`, `Change the quoted text to “${w}”`, inQuotes); } }, e('di"', 'Empty the quotes', inQuotes), e('da"', 'Delete the string, quotes included', inQuotes)] },
      { id: 'brackets', title: 'Inside brackets', kind: EDIT, acts: WALK, reach: 5,
        text: ['<kbd>i</kbd><kbd>(</kbd>, <kbd>i</kbd><kbd>[</kbd> and <kbd>i</kbd><kbd>{</kbd> select what is between brackets, across lines if needed. Opening and closing bracket mean the same.',
          'On keyboards where brackets are awkward, <kbd>i</kbd><kbd>b</kbd> stands for round and <kbd>i</kbd><kbd>B</kbd> for curly ones.'],
        keys: [['ci(', 'change inside ( )'], ['di[', 'delete inside [ ]'], ['da(', 'delete with brackets'], ['di{', 'delete the block’s body'], ['dib', 'same as di(']],
        ops: [e('di(', 'Empty the round brackets', inPair('(', ')')), { make: () => { const w = spare(); return e(`ci(${w}<Esc>`, `Change what is in the brackets to “${w}”`, inPair('(', ')')); } }, e('di[', 'Empty the square brackets', inPair('[', ']')), e('da(', 'Delete the brackets and what is in them', inPair('(', ')')), e('di{', 'Delete the body of this block', inBlock)] },
      { id: 'inner-paragraph', title: 'Whole paragraphs', kind: EDIT, acts: ['j', 'k', '{', '}'], reach: 5,
        text: ['<kbd>i</kbd><kbd>p</kbd> is the block of lines you are in, up to the blank lines around it. <kbd>a</kbd><kbd>p</kbd> takes a blank line along.',
          '<kbd>d</kbd><kbd>a</kbd><kbd>p</kbd> removes a block without leaving a double gap.'],
        keys: [['dip', 'delete the paragraph'], ['dap', 'delete it and a blank line'], ['yip', 'copy it'], ['>ip', 'indent it']],
        ops: [e('dap', 'Delete this paragraph and one blank line', lineHead), e('dip', 'Delete this paragraph, keep the blank lines', lineHead), e('>ip', 'Indent this paragraph', lineHead)] },
    ] },
    { name: 'Visual mode', lessons: [
      { id: 'visual', title: 'Select, then act', kind: EDIT, acts: WALK, reach: 5,
        text: ['<kbd>v</kbd> starts a selection that grows as you move. Then one verb acts on it: <kbd>d</kbd>, <kbd>c</kbd>, <kbd>y</kbd>, <kbd>U</kbd>. <kbd>o</kbd> jumps to the other end so you can adjust that side.',
          'If a verb and a motion would do, use those, because dot can repeat them. Visual mode is for when you want to see it first.'],
        keys: [['v', 'select characters'], ['o', 'jump to the other end'], ['ved', 'select to word end, delete'], ['viwU', 'select word, upper-case']],
        ops: [e('v2ed', 'Select from here to the end of the second word and delete it', (s, c) => midWord(s, c) && /^\w+ \w+/.test(s.slice(c))), e('viwU', 'Select this word and make it upper case', (s, c) => inWord(s, c) && /[a-z]/.test(s[c])), e('v$hd', 'Select to the line end and delete it', midWord), e('vecquiet<Esc>', 'Select this word and change it to “quiet”', longWord)] },
      { id: 'visual-line', title: 'Select lines', kind: EDIT, acts: ['j', 'k', '{', '}'], reach: 4,
        text: ['<kbd>V</kbd> selects whole lines, wherever the cursor is in them. Extend with <kbd>j</kbd>, <kbd>k</kbd> or <kbd>}</kbd>, then act.',
          'To move a block: select it, <kbd>d</kbd>, go to its new place, <kbd>p</kbd>.'],
        keys: [['V', 'select lines'], ['Vjd', 'delete two lines'], ['Vj>', 'indent two lines'], ['VjJ', 'join two lines']],
        ops: [e('Vjd', 'Select this line and the next and delete them', next(1)), e('V2j>', 'Select three lines and indent them', next(2)), e('VjyP', 'Copy this line and the next, and paste them above', next(1)), e('Vjdp', 'Move these two lines below the one after them', next(2))] },
    ] },
  ];
  const LESSONS = UNITS.flatMap((u) => u.lessons);
  const byId = Object.fromEntries(LESSONS.map((l) => [l.id, l]));

  // ---- generator ----
  const pick = (a) => a[Math.floor(Math.random() * a.length)];
  const cost = (k) => Vim.parse(k).length;
  const same = (a, f) => a === f || (f[0] === '#' && a.length > 1 && /^[1-9]\d*./.test(a) && a.replace(/^\d+/, '') === f.slice(1)) || ('fFtT/'.includes(f) && a[0] === f && a.length > 1);

  // Turns wildcards into concrete keys for the cursor's current line.
  function expand(acts, lines, r, c) {
    const out = [], s = lines[r];
    for (const a of acts) {
      if (a === '#G') lines.forEach((_, i) => out.push(i + 1 + 'G'));
      else if (a[0] === '#' && a.length > 1) for (let i = 2; i < 10; i++) out.push(i + a.slice(1));
      else if (a === '/*') {
        const words = new Set(lines.flatMap((x) => x.match(/\w{3,}/g) || []).map((w) => w.slice(0, 3)));
        for (const w of words) out.push(`/${w}<CR>`, `/${w}<CR>n`);
      } else if (a[1] === '*' && a.length === 2) {
        const fwd = a[0] === 'f' || a[0] === 't';
        for (const ch of new Set(fwd ? s.slice(c + 1) : s.slice(0, c))) if (ch !== ' ') out.push(a[0] + ch, a[0] + ch + ';');
      } else out.push(a);
    }
    return out;
  }

  // Shortest routes from a start position to everywhere within `max` keys (Dijkstra over cursor positions).
  function routes(lines, start, acts, max, height) {
    const v = new Vim({ lines, height });
    const id = (s) => `${s.r},${s.c},${s.top}`, buckets = Array.from({ length: max + 1 }, () => []);
    const best = new Map(), cache = new Map();
    const first = { ...start, cost: 0, path: [] };
    buckets[0].push(first);
    best.set(id(first), 0);
    const spots = new Map();
    for (let d = 0; d <= max; d++) for (const s of buckets[d]) {
      if (best.get(id(s)) < d) continue;
      const spot = `${s.r},${s.c}`;
      if (!spots.has(spot)) spots.set(spot, s);
      if (d === max) continue;
      const key = acts.some((a) => a[1] === '*') ? spot : 'all';
      if (!cache.has(key)) cache.set(key, expand(acts, lines, s.r, s.c).map((k) => [k, Vim.parse(k)]));
      for (const [k, toks] of cache.get(key)) {
        const nd = d + toks.length;
        if (nd > max) continue;
        v.r = s.r; v.c = s.c; v.want = s.c; v.top = s.top;
        v.feed(toks);
        const n = { r: v.r, c: v.c, top: v.top, cost: nd, path: [...s.path, k] };
        if (!(best.get(id(n)) <= nd)) { best.set(id(n), nd); buckets[nd].push(n); }
      }
    }
    return [...spots.values()];
  }

  const longText = () => {
    const pool = [...TEXTS].sort(() => Math.random() - 0.5).slice(0, 4);
    return pool.flatMap((t, i) => (i ? ['', ...t] : t));
  };
  const HEIGHT = 14;

  function tryTask(l, only) {
    const lines = l.long ? longText() : pick(TEXTS);
    const r = Math.floor(Math.random() * lines.length);
    if (!lines[r]) return null;
    const c = l.startOfLine || l.id === 'lines' ? indent(lines[r]) : Math.floor(Math.random() * lines[r].length);
    const v0 = new Vim({ lines, r, c, height: HEIGHT });
    const start = { r: v0.r, c: v0.c, top: v0.top };
    const base = { lesson: l.id, lines, start, height: HEIGHT, rel: !!l.rel };
    const check = (keys) => new Vim({ lines, ...start, height: HEIGHT }).feed(keys);

    if (l.kind === MOVE) {
      const ok = routes(lines, start, l.acts, l.max, HEIGHT).filter((s) =>
        s.cost >= l.min && (!l.sameLine || s.r === r) && (l.id === 'scroll' || l.id === 'paragraphs' || lines[s.r].trim()) &&
        s.path.some((a) => l.focus.some((f) => same(a, f))));
      if (!ok.length) return null;
      const t = pick(ok), end = check(t.path.join(''));
      if (end.r !== t.r || end.c !== t.c) return null;
      return { ...base, kind: MOVE, say: 'Move to the marked character', target: { r: t.r, c: t.c }, sol: t.path, par: t.cost };
    }
    const raw = only || pick(l.ops), op = raw.make ? raw.make() : raw;
    const near = routes(lines, start, l.acts, l.reach, HEIGHT).filter((s) => op.at(lines[s.r], s.c, s.r, lines));
    if (!near.length) return null;
    const t = pick(near), sol = [...t.path, op.k], end = check(sol.join(''));
    if (end.text === lines.join('\n') || end.mode !== 'normal') return null;
    return { ...base, kind: EDIT, say: op.say, target: { r: t.r, c: t.c }, goal: end.lines, sol, par: cost(sol.join('')) };
  }
  function makeTask(id, only) {
    for (let i = 0; i < 400; i++) { const t = tryTask(byId[id], only); if (t) return t; }
    throw new Error('No exercise found for ' + id);
  }

  const api = { UNITS, LESSONS, byId, TEXTS, makeTask, cost };
  root.Trainer = api;
  if (typeof module !== 'undefined') module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
