// Compatibility exports for old development pages use the same new project icon.
import brandIcon from "./soundscape/brand-icon.svg?raw";
export const labelMarkSvg = brandIcon;
// Hidden anchors preserve the legacy boot controller's DOM contract; no old mark is drawn.
export const logo = brandIcon.replace('</svg>', '<path display="none" d="M0 0"/><path display="none" d="M0 0"/><text display="none"></text></svg>');
export const bootMarkContour = "M0 0";
// Optical spacing for this fixed wordmark, measured from the reference glyphs.
const analysisPositions = [2, 28, 55, 81, 103, 129, 154, 166];
export const brandHeading = `<h1>SOUNDSCAPE</h1><div>SYNTHESIZE INFORMATION</div><p><span class="brand-analysis" role="img" aria-label="ANALYSIS">${[..."ANALYSIS"].map((letter, i) => `<span aria-hidden="true" style="left:${analysisPositions[i]}px">${letter}</span>`).join("")}</span> <b>OS</b></p>`;
