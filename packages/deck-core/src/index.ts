export {
  parseDeck,
  serializeDeck,
  innerHtmlOf,
  outerHtmlOf,
  listSlides,
  getSlidesContainer,
  type DomParserLike,
  type SlideRef,
} from './deck';
export { snapshotNode, type NodeSnapshot } from './snapshot';
export { getSlideAt, slidePath, closestSlide, slideTitle, isStack, type SlidePath } from './slides';
export {
  createStarterDeck,
  escapeHtml,
  STARTER_CUSTOM_CSS,
  DEFAULT_THEME,
  CANVAS_WIDTH,
  CANVAS_HEIGHT,
  type StarterDeckOptions,
} from './template';
export {
  findRevealAssets,
  revealAssetStatus,
  rewriteRevealAssets,
  revealCoreScript,
  BUNDLED_REVEAL_DIR,
  REVEAL_THEMES,
  REVEAL_PLUGINS,
  type RevealAsset,
  type RevealAssetStatus,
} from './reveal-assets';
export {
  findEditableBlocks,
  cleanEditedHtml,
  parseSlidesEdit,
  NODE_ID_ATTR,
  TEXT_BLOCK_SELECTOR,
  type SlidesEditResult,
} from './editing';
export {
  History,
  applyHistoryEntry,
  type HistoryEntry,
  type ApplyResult,
  type PushOptions,
} from './history';
export { readStyleProps, writeStyleProps } from './style';
export {
  positionableChildren,
  isPositioned,
  isFreeLayout,
  hasFixedHeight,
  isMedia,
  readBox,
  setBox,
  setRotation,
  freezeSlide,
  paintOrder,
  changeZOrder,
  uniqueId,
  renameIds,
  duplicateElement,
  alignRects,
  boundsOf,
  DUPLICATE_OFFSET,
  type Box,
  type Rect,
  type ZOrderOp,
  type AlignEdge,
} from './layout';
export {
  insertSlideAfter,
  insertVerticalBelow,
  duplicateSlide,
  deleteSlide,
  moveSlide,
  dropTarget,
  keyboardMoveTarget,
  NEW_SLIDE_HTML,
  type MoveTarget,
} from './slide-ops';
