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
//   rim     second line around the board and boxes
//   title   colours of the title on black, top to bottom
const STYLES = {
    'COLOR':       { blocks: 'images/blocks-color.png', thin: true },     // the normal look
    'ELECTRONIKA': { blocks: 'images/blocks-electronika.png', dots: true, shades: ['#000000', '#00ff00', '#00ff00', '#00ff00'] },     // 1984
    'IBM PC':      { blocks: 'images/blocks-ibmpc.png', dots: true, shades: ['#000000', '#5555ff', '#aaaaaa', '#aaaaaa'],              // 1986
                     title: ['#ffff55', '#0000aa', '#0000aa', '#ffff55'] },
    'SEGA':        { blocks: 'images/blocks-sega.png', shades: ['#000000', '#b5bdb5', '#848c84', '#f7f7f7'],                           // 1988
                     title: ['#e64a5b', '#a40000', '#a40000', '#a40000'], rim: '#7b736b', page: 'url(images/beach-sega.png) center / cover' },
    'NES':         { blocks: 'images/blocks-nes.png', shades: ['#000000', '#b4ebf1', '#656665', '#fffdfe'],                            // 1989
                     title: ['#5be430', '#b53020', '#63b0fe', '#e3e494'], rim: '#656665', page: 'url(images/bricks-nes.png) 0 0 / 192px' },
    'GAME BOY':    { blocks: 'images/blocks-gameboy.png', shades: ['#98a50a', '#5f7c00', '#2f5a00', '#123c00'] },                      // 1989
    'POCKET':      { blocks: 'images/blocks-pocket.png', shades: ['#c2ce93', '#818d66', '#3a4c3a', '#07100e'] },                       // 1996
    'TETRIS DX':   { blocks: 'images/blocks-dx.png', shades: ['#f8f8f8', '#b8d8f8', '#185088', '#000000'], board: '#c0c0c0',         // 1998
                     rim: '#4890d0', page: 'url(images/checks-dx.png) 0 0 / 64px' },
};
let styleName, style, shades;       // COLOR has no shades

function setStyle(name) {
    styleName = Object.hasOwn(STYLES, name) ? name : 'COLOR';
    style = STYLES[styleName];
    shades = style.shades;
    localStorage.setItem('tetrisStyle', styleName);
    const root = document.documentElement, black = shades?.[0] === '#000000';
    root.classList.toggle('shaded', !!shades);
    root.classList.toggle('black', black);
    root.classList.toggle('pattern', !!style.page);
    root.style.setProperty('--page', style.page || '');
    root.style.setProperty('--rim', style.rim || '');
    for (let i = 0; i < 4; i++) {
        root.style.setProperty('--shade' + i, shades?.[i] || '');
        root.style.setProperty('--title' + i, style.title?.[i] || '');
    }
    const bar = document.querySelector('meta[name="theme-color"]');
    if (bar) bar.content = !shades ? '#111111' : black ? shades[0] : shades[3];
}
setStyle(localStorage.getItem('tetrisStyle'));
