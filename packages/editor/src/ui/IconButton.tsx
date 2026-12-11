import type { ButtonHTMLAttributes, Ref } from 'react';
import type { LucideIcon } from 'lucide-react';

interface Props extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'title'> {
  icon: LucideIcon;
  /** Accessible name (and tooltip name). Shown as text when `showLabel` is set. */
  label: string;
  /** Longer tooltip text under the name. */
  detail?: string;
  /** Keyboard shortcut shown in the tooltip. */
  shortcut?: string;
  showLabel?: boolean;
  /** A small icon after the label (e.g. a chevron for menus). */
  trailing?: LucideIcon;
  ref?: Ref<HTMLButtonElement>;
}

/** A button with an icon, named by `label` (as `aria-label` when the label isn't shown). */
export function IconButton({
  icon: Icon,
  label,
  detail,
  shortcut,
  showLabel,
  trailing: Trailing,
  className,
  ...rest
}: Props) {
  return (
    <button
      type="button"
      {...rest}
      aria-label={showLabel ? undefined : label}
      data-tip={label}
      data-tip-detail={detail}
      data-shortcut={shortcut}
      className={['icon-button', showLabel ? 'with-label' : '', className ?? '']
        .filter(Boolean)
        .join(' ')}
    >
      <Icon size={16} strokeWidth={1.75} aria-hidden="true" />
      {showLabel && <span>{label}</span>}
      {Trailing && (
        <Trailing size={14} strokeWidth={1.75} aria-hidden="true" className="trailing" />
      )}
    </button>
  );
}
