// Screen styles, used by both pages. The colours come from the real machines and games.
//   blocks  sprite sheet of 8x8 blocks, four in a row:
//             I lying down, left to right
//             I standing up, top to bottom
//             J L O S
//             T Z, then an empty cell for even and odd columns (used with dots)
//           Taller sheets hold the next levels below that.
//   thin    keep the outer edges of the blocks thin at any size
//   dots    fill the board with the empty cells of the sheet
//   shades  four colours for the page and menus: menus and panels, shadows, title, page and text.
//           With black first, text is bright and boxes have lines in the second colour.
//   board   colour of the board, if it isn't the first shade
//   page    background of the page
//   title   colours of the title on black, top to bottom
const STYLES = {
    'COLOR':       { blocks: 'images/blocks-color.png', thin: true },     // the normal look
    'ELECTRONIKA': { blocks: 'images/blocks-electronika.png', dots: true, shades: ['#000000', '#00ff00', '#00ff00', '#00ff00'] },     // 1984
    'IBM PC':      { blocks: 'images/blocks-ibmpc.png', dots: true, shades: ['#000000', '#5555ff', '#aaaaaa', '#aaaaaa'],              // 1986
                     title: ['#00aaaa', '#00aa00', '#00aa00', '#ffff55'] },
    'SEGA':        { blocks: 'images/blocks-sega.png', shades: ['#000000', '#b5bdb5', '#848c84', '#f7f7f7'],                           // 1988
                     title: ['#f7f7f7', '#d6f7de', '#a4f7b5', '#84f78c'], page: 'url(images/beach-sega.png) center / cover' },
    'NES':         { blocks: 'images/blocks-nes.png', shades: ['#000000', '#a4f7ee', '#7f7f7f', '#f8f8f8'],                            // 1989
                     title: ['#58e354', '#de2d00', '#43c5ff', '#ffe6a5'], page: 'url(images/bricks-nes.png) 0 0 / 192px' },
    'GAME BOY':    { blocks: 'images/blocks-gameboy.png', shades: ['#98a50a', '#5f7c00', '#2f5a00', '#123c00'] },                      // 1989
    'POCKET':      { blocks: 'images/blocks-pocket.png', shades: ['#c2ce93', '#818d66', '#3a4c3a', '#07100e'] },                       // 1996
    'TETRIS DX':   { blocks: 'images/blocks-dx.png', shades: ['#f8f8f8', '#3a9578', '#013080', '#144115'], board: '#e761e0' },         // 1998
};
let styleName, style, shades;       // COLOR has no shades

function setStyle(name) {
    styleName = name in STYLES ? name : 'COLOR';
    style = STYLES[styleName];
    shades = style.shades;
    localStorage.setItem('tetrisStyle', styleName);
    const root = document.documentElement, black = shades?.[0] === '#000000';
    root.classList.toggle('shaded', !!shades);
    root.classList.toggle('black', black);
    root.style.setProperty('--page', style.page || '#000');
    for (let i = 0; i < 4; i++) {
        root.style.setProperty('--shade' + i, shades?.[i] || '');
        root.style.setProperty('--title' + i, style.title?.[i] || '');
    }
    const bar = document.querySelector('meta[name="theme-color"]');
    if (bar) bar.content = !shades ? '#111111' : black ? shades[0] : shades[3];
}
setStyle(localStorage.getItem('tetrisStyle'));
