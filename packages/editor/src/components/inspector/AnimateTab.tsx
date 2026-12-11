import { Play, Square } from 'lucide-react';
import { IconButton } from '../../ui/IconButton';
import { useRef } from 'react';
import {
  FRAGMENT_EFFECTS,
  REVEAL_OPTIONS,
  isOutsideDeckUrl,
  type FragmentEffect,
} from '@slidesmith/deck-core';
import type { SelectionCommands, SelectionInfo } from '../../preview/SelectionController';
import type { DeckSession, SlideItem } from '../../session/DeckSession';
import { BuildOrderList } from './BuildOrderList';
import { CheckField, Group, SelectField, effectLabel } from './fields';
import { SvgAnimPanel, type AnimActions } from './SvgAnimPanel';

export type AnimateMode = 'object' | 'slide';

interface Props {
  /** Template mode: SVG animation steps can't be stored in templates. */
  templateMode?: boolean;
  mode: AnimateMode;
  onMode: (mode: AnimateMode) => void;
  info: SelectionInfo;
  selection: SelectionCommands;
  session: DeckSession;
  section: Element | null;
  slide: SlideItem | null;
  revision: number;
  readOnly: boolean;
  /** The deck's default transition (for the "Deck default" label). */
  deckTransition: string;
  onShowStep: (section: Element | null, step: number | null) => void;
  svg: Element | null;
  layer: string | null;
  onLayer: (id: string | null) => void;
  anim: AnimActions;
  onMakeAnimatable: (img: Element, file?: File) => void;
}

/** "Make animatable" for `<img src="….svg">`; files outside the deck folder are chosen again. */
function SvgImageGroup({
  img,
  onMakeAnimatable,
}: {
  img: Element;
  onMakeAnimatable: Props['onMakeAnimatable'];
}) {
  const input = useRef<HTMLInputElement>(null);
  const src = img.getAttribute('src') ?? '';
  const outside = isOutsideDeckUrl(src);
  return (
    <Group title="SVG image">
      {outside ? (
        <>
          <p className="warning small">
            This picture is loaded from outside the deck folder (<code>{src}</code>). slidesmith can
            only read files inside the deck folder, and the deck breaks when the folder is moved.
          </p>
          <p className="muted small">
            Choose the file to copy it into <code>assets/</code> and inline it.
          </p>
          <button type="button" className="small" onClick={() => input.current?.click()}>
            Choose SVG file…
          </button>
          <input
            ref={input}
            type="file"
            accept="image/svg+xml,.svg"
            hidden
            data-testid="svg-replace-input"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (file) onMakeAnimatable(img, file);
            }}
          />
        </>
      ) : (
        <>
          <p className="muted small">
            This SVG is placed as a picture. Inline it to animate its groups.
          </p>
          <button type="button" className="small" onClick={() => onMakeAnimatable(img)}>
            Make animatable
          </button>
        </>
      )}
    </Group>
  );
}

const TRANSITIONS = REVEAL_OPTIONS.transition.values as readonly string[];
const SPEEDS = REVEAL_OPTIONS.transitionSpeed.values as readonly string[];

function FragmentFields({ info, selection }: Pick<Props, 'info' | 'selection'>) {
  const { effect, isList, oneByOne } = info.fragment;
  return (
    <>
      <label className="field" title="Reveal step by step when presenting">
        <span>Fragment</span>
        <select
          aria-label="Fragment"
          value={effect ?? 'none'}
          onChange={(e) => {
            const v = e.target.value;
            if (v === 'mixed') return;
            selection.setFragment(v === 'none' ? null : (v as FragmentEffect), oneByOne);
          }}
        >
          {effect === 'mixed' && <option value="mixed">(mixed)</option>}
          <option value="none">None (always visible)</option>
          {FRAGMENT_EFFECTS.map((f) => (
            <option key={f} value={f}>
              {effectLabel(f)}
            </option>
          ))}
        </select>
      </label>
      {isList && (
        <CheckField
          label="One by one"
          title="Reveal the list items one after another"
          checked={oneByOne}
          onChange={(checked) =>
            selection.setFragment(effect && effect !== 'mixed' ? effect : 'fade-in', checked)
          }
        />
      )}
    </>
  );
}

function SlideFields(props: Props) {
  const { session, section, slide, readOnly, deckTransition } = props;
  const transition = section?.getAttribute('data-transition') ?? '';
  const speed = section?.getAttribute('data-transition-speed') ?? '';
  const known = (v: string, list: readonly string[]) => v === '' || list.includes(v);
  const set = (name: string, value: string, label: string) => {
    if (section) session.setSlideAttributes(section, { [name]: value || null }, label);
  };
  return (
    <>
      <Group title="From the previous slide">
        <CheckField
          label="Auto-animate from previous slide"
          title="Elements that appear on both slides move and morph into place"
          checked={!!slide?.autoAnimate}
          disabled={readOnly || !slide?.canAutoAnimate}
          onChange={(on) => slide && session.setAutoAnimate(slide.path, on)}
        />
        <p className="muted small">
          {slide?.canAutoAnimate
            ? 'Matching elements (same text or image) are linked automatically.'
            : 'The first slide has no previous slide.'}
        </p>
      </Group>
      <Group title="Transition">
        <SelectField
          label="Effect"
          value={transition}
          disabled={readOnly || !section}
          options={[
            { value: '', label: `Deck default (${deckTransition})` },
            ...(known(transition, TRANSITIONS) ? [] : [{ value: transition, label: transition }]),
            ...TRANSITIONS.map((t) => ({ value: t, label: effectLabel(t) })),
          ]}
          onChange={(v) => set('data-transition', v, 'Slide transition')}
        />
        <SelectField
          label="Speed"
          value={speed}
          disabled={readOnly || !section}
          options={[
            { value: '', label: 'Deck default' },
            ...(known(speed, SPEEDS) ? [] : [{ value: speed, label: speed }]),
            ...SPEEDS.map((t) => ({ value: t, label: effectLabel(t) })),
          ]}
          onChange={(v) => set('data-transition-speed', v, 'Transition speed')}
        />
        <p className="muted small">Transitions play when presenting, not in the editor.</p>
      </Group>
    </>
  );
}

/** Object animations (fragments, build order) and slide animations (auto-animate, transition). */
export function AnimateTab(props: Props) {
  const { mode, onMode, info, selection, section, anim } = props;
  const single = info.count === 1 ? info.elements[0]! : null;
  const svgImage =
    single?.localName === 'img' && /\.svg(?:[?#].*)?$/i.test(single.getAttribute('src') ?? '')
      ? single
      : null;
  const hasSvg =
    !!section &&
    Array.from(section.querySelectorAll('svg[data-ss-svg]')).some(
      (s) => s.closest('section') === section,
    );
  return (
    <>
      <div className="play-row">
        {anim.playing ? (
          <IconButton
            icon={Square}
            label="Stop"
            showLabel
            className="small"
            onClick={anim.stopPlaying}
          />
        ) : (
          <IconButton
            icon={Play}
            label="Play slide"
            showLabel
            className="small"
            disabled={!section}
            detail="Play the slide's build steps and animations"
            onClick={anim.playSlide}
          />
        )}
      </div>
      <div className="segmented" role="group" aria-label="Animate">
        <button type="button" aria-pressed={mode === 'object'} onClick={() => onMode('object')}>
          Object
        </button>
        <button type="button" aria-pressed={mode === 'slide'} onClick={() => onMode('slide')}>
          Slide
        </button>
      </div>
      {mode === 'object' ? (
        <>
          <Group title="Selected element">
            {info.count && !props.readOnly ? (
              <FragmentFields info={info} selection={selection} />
            ) : (
              <p className="muted small">
                Select an element to make it appear step by step (a fragment).
              </p>
            )}
          </Group>
          {svgImage && !props.readOnly && (
            <SvgImageGroup img={svgImage} onMakeAnimatable={props.onMakeAnimatable} />
          )}
          {section && (props.svg || hasSvg) && props.templateMode && (
            <p className="muted small" data-testid="template-mode-note">
              SVG animation steps can’t be stored in templates. Add them on the slides made from it.
            </p>
          )}
          {section && (props.svg || hasSvg) && !props.templateMode && (
            <SvgAnimPanel
              session={props.session}
              section={section}
              svg={props.svg}
              layer={props.layer}
              onLayer={props.onLayer}
              revision={props.revision}
              readOnly={props.readOnly}
              actions={anim}
            />
          )}
          <BuildOrderList
            session={props.session}
            section={props.section}
            revision={props.revision}
            readOnly={props.readOnly}
            onShowStep={props.onShowStep}
          />
        </>
      ) : (
        <SlideFields {...props} />
      )}
    </>
  );
}
