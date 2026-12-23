# Motionary

A free trainer for Vim motions. Open `index.html` in a browser; there is nothing to install or build.

- `vim.js`: the Vim engine
- `lessons.js`: lessons, sample texts and the exercise generator. Add a lesson by adding an entry to `UNITS`.
- `app.js`, `index.html`, `style.css`: the page
- `node test/lessons.js`: checks that generated exercises can be solved as stated
- `node test/against-nvim.js 900 7`: compares the engine with a local Neovim on 900 random commands (seed 7)
