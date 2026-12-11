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
export {
  getSlideAt,
  slidePath,
  closestSlide,
  slideTitle,
  slideHeading,
  isStack,
  type SlidePath,
} from './slides';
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
export { sanitizeFragment } from './sanitize';
export {
  FRAGMENT_EFFECTS,
  getFragmentEffect,
  setFragmentEffect,
  isList,
  isListOneByOne,
  setListOneByOne,
  fragmentSteps,
  setFragmentOrder,
  codeLineSteps,
  stepLabel,
  animStepLabel,
  type FragmentEffect,
  type Step,
  type StepItem,
} from './fragments';
export {
  findNotes,
  notesHtmlForAi,
  sanitizeNotesHtml,
  setNotesHtml,
  slideTextForAi,
  type SlideNotes,
} from './notes';
export { insertChildIndented, formatSlide, lineIndent } from './format';
export {
  getSlideNumberStyle,
  setSlideNumberStyle,
  getCssBlock,
  setCssBlock,
  wrapCssBlock,
  PLAIN_SLIDE_NUMBER_CSS,
  type CssBlockId,
  type SlideNumberStyle,
} from './custom-css';
export {
  SYSTEM_FONTS,
  THEME_BLOCK_TITLE,
  designBundledFonts,
  fontStack,
  isEmptyDesign,
  readThemeDesign,
  setThemeBlock,
  themeBlockCss,
  themeBlockText,
  type BundledFont,
  type FontChoice,
  type SystemFontId,
  type ThemeBackground,
  type ThemeDesign,
} from './theme-design';
export {
  countPositionedSlides,
  getSlideSize,
  isValidSlideSize,
  presetOf,
  REVEAL_DEFAULT_SIZE,
  scaleDeckLayout,
  scaleSlideLayout,
  setSlideSize,
  SLIDE_SIZE_MAX,
  SLIDE_SIZE_MIN,
  SLIDE_SIZE_PRESETS,
  type SlideSize,
  type SlideSizeInfo,
  type SlideSizePreset,
} from './slide-size';
export {
  getRevealOptions,
  setRevealOption,
  REVEAL_OPTIONS,
  type RevealOptionName,
  type RevealOptionValue,
  type RevealOptions,
} from './reveal-config';
export {
  CODE_LANGUAGES,
  codeElementOf,
  isCodeBlock,
  readCodeBlock,
  writeCodeBlock,
  trimCode,
  isValidLineSteps,
  type CodeBlock,
} from './code';
export { isMathBlock, readMathBlock, writeMathBlock, mathBlockText } from './math';
export {
  isAutoAnimateFromPrevious,
  canAutoAnimate,
  setAutoAnimateFromPrevious,
  pairAutoAnimateElements,
} from './auto-animate';
export {
  enablePlugins,
  removePlugins,
  mathPluginKind,
  katexConfig,
  pluginStatus,
  manualPluginInstructions,
  DECK_PLUGINS,
  HIGHLIGHT_STYLESHEET,
  KATEX_LOCAL,
  type DeckPlugin,
  type DeckPluginId,
  type PluginStatus,
  type EnablePluginsResult,
  type RemovePluginsResult,
} from './reveal-init';
export {
  findThemeLink,
  getTheme,
  setTheme,
  findCustomCssLink,
  addCustomCssLink,
  CUSTOM_CSS_PATH,
  type RevealTheme,
} from './theme';
export {
  parseTemplate,
  instantiateTemplate,
  slideToTemplate,
  templateImages,
  fillImagePlaceholder,
  nameFromFile,
  templateDocument,
  templateFromSection,
  placeholderPrompt,
  setTextPlaceholder,
  createImagePlaceholder,
  copyName,
  templateFileName,
  PLACEHOLDER_ATTR,
  IMAGE_PLACEHOLDER_ATTR,
  TEMPLATE_NAME_ATTR,
  TEMPLATE_SIZE_ATTR,
  templateSize,
  ASSET_NAME_ATTR,
  type ParsedTemplate,
} from './templates';
export {
  positionableChildren,
  isPositioned,
  isFreeLayout,
  hasFixedHeight,
  isMedia,
  readBox,
  setBox,
  setRotation,
  MEDIA_UNCLAMPED,
  freezeSlide,
  paintOrder,
  changeZOrder,
  setZOrder,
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
export * from './anim-schema';
export * from './svg-import';
export * from './svg-anim-model';
export * from './svg-layers';
export * from './shapes';
export * from './shape-geometry';
export * from './scale';
export * from './path-data';
export * from './ai-slide';
export * from './ai-anim';
export * from './export';
export * from './zip';
export * from './thumbnail';
export * from './print';
