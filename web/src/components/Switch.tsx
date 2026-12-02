/** The one on/off switch. Its look is `.switch` in styles.css; a row that is
 * itself the button shows a bare `<span class="switch">` instead. */
export function Switch(props: { on: boolean; label: string; onChange: (on: boolean) => void }) {
  return (
    <button
      class="switch"
      classList={{ on: props.on }}
      role="switch"
      aria-checked={props.on}
      aria-label={props.label}
      data-tip={props.label}
      onClick={() => props.onChange(!props.on)}
    />
  );
}
