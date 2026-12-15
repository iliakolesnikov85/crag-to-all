import type { AuditChange, AuditEntryView, AuditValueChange } from '@crag-to-all/shared-crag';
import Button from '../ui/Button';
import Modal from '../ui/Modal';
import {
  ACTION_LABELS,
  SUB_ACTION_LABELS,
  TARGET_TYPE_LABELS,
  formatAuditTime,
  formatAuditValue,
  groupSubChanges,
  routeChangeLabel,
} from './auditFormat';
import './AuditEntryDialog.scss';

const SAFE_LINK_PATTERN = /^https?:\/\//i;

interface AuditEntryDialogProps {
  entry: AuditEntryView;
  /** The crag's current name, when the crag list knows it. */
  cragName?: string;
  onClose: () => void;
}

function ValueChange({ before, after }: AuditValueChange) {
  return (
    <div className="audit-entry__diff">
      <div className="audit-entry__side audit-entry__side--before">
        <span className="audit-entry__side-label">Before</span>
        <pre className="audit-entry__value">{formatAuditValue(before)}</pre>
      </div>
      <div className="audit-entry__side audit-entry__side--after">
        <span className="audit-entry__side-label">After</span>
        <pre className="audit-entry__value">{formatAuditValue(after)}</pre>
      </div>
    </div>
  );
}

function ChangeItem({ change }: { change: AuditChange }) {
  const field = <strong className="audit-entry__field">{change.field}</strong>;
  const routeLabel = routeChangeLabel(change);
  /** `Route added: Classic` for a route, else `images: added topo.webp`. */
  const heading = (verb: string, item: string) => (routeLabel ? (
    <><strong className="audit-entry__field">{routeLabel}</strong>: {item}</>
  ) : (
    <>{field}: {verb} {item}</>
  ));
  switch (change.op) {
    case 'set':
      return (
        <li className="audit-entry__change">
          {field}
          <ValueChange before={change.before} after={change.after} />
        </li>
      );
    case 'added':
    case 'removed':
      return (
        <li className="audit-entry__change">
          {heading(change.op === 'added' ? 'added' : 'removed', change.label || change.key)}
          <details className="audit-entry__more">
            <summary>Value</summary>
            <pre className="audit-entry__value">{formatAuditValue(change.value)}</pre>
          </details>
        </li>
      );
    case 'changed':
      return (
        <li className="audit-entry__change">
          {heading('changed', change.label || change.key)}
          <ul className="audit-entry__subchanges">
            {Object.entries(change.fields).map(([name, value]) => (
              <li key={name}>
                <strong className="audit-entry__field">{name}</strong>
                <ValueChange before={value.before} after={value.after} />
              </li>
            ))}
          </ul>
        </li>
      );
    case 'reordered':
      return <li className="audit-entry__change">{field}: reordered</li>;
    default:
      return null;
  }
}

function ActorFacts({ entry }: { entry: AuditEntryView }) {
  const { actor, actorAccount } = entry;
  if (actor.type === 'system') {
    return (
      <>
        {actor.name} <span className="audit-entry__muted">(system)</span>
        {actor.triggeredBy ? <div>Started by {actor.triggeredBy}</div> : null}
        {actor.runUrl && SAFE_LINK_PATTERN.test(actor.runUrl) ? (
          <div>
            <a href={actor.runUrl} target="_blank" rel="noopener noreferrer">Open the run</a>
          </div>
        ) : null}
      </>
    );
  }
  const current = actorAccount?.name || actorAccount?.email;
  return (
    <>
      {current ? <div>{current}</div> : null}
      <div>
        {actor.email ?? 'No email'}
        {actor.superadmin ? <span className="audit-entry__muted"> (superadmin)</span> : null}
      </div>
      <div className="audit-entry__muted">
        User id <code>{actor.uid}</code>
      </div>
    </>
  );
}

function AuditEntryDialog({ entry, cragName, onClose }: AuditEntryDialogProps) {
  const { target, versions, changes, snapshot, meta } = entry;
  const hasChanges = Boolean(changes && changes.length > 0);
  // An update lists its routes among the changes. A sector create or delete lists them here.
  const routeGroups = hasChanges ? [] : groupSubChanges(entry);
  return (
    <Modal
      open
      wide
      title={ACTION_LABELS[entry.action]}
      onClose={onClose}
      footer={<Button variant="secondary" onClick={onClose}>Close</Button>}
    >
      <dl className="audit-entry__facts">
        <dt>When</dt>
        <dd>
          <time dateTime={entry.ts}>{formatAuditTime(entry.ts)}</time>{' '}
          <span className="audit-entry__muted">{entry.ts}</span>
        </dd>
        <dt>Who</dt>
        <dd><ActorFacts entry={entry} /></dd>
        {entry.cragId ? (
          <>
            <dt>Crag</dt>
            <dd>
              {cragName && cragName !== entry.cragId ? `${cragName} ` : null}
              <code>{entry.cragId}</code>
            </dd>
          </>
        ) : null}
        <dt>Target</dt>
        <dd>
          {TARGET_TYPE_LABELS[target.type]}: {target.label ? `${target.label} ` : null}
          <code>{target.id}</code>
        </dd>
        {versions ? (
          <>
            <dt>Version</dt>
            <dd>{versions.before ?? '—'} → {versions.after ?? '—'}</dd>
          </>
        ) : null}
        {entry.requestId ? (
          <>
            <dt>Request id</dt>
            <dd><code>{entry.requestId}</code></dd>
          </>
        ) : null}
      </dl>

      {entry.truncated ? (
        <p className="audit-entry__notice">
          Some values were too large to keep. Their field names are kept.
        </p>
      ) : null}

      {changes && hasChanges ? (
        <section className="audit-entry__section">
          <h3 className="audit-entry__heading">Changes</h3>
          <ul className="audit-entry__changes">
            {changes.map((change, index) => (
              <ChangeItem key={`${change.op}-${change.field}-${index}`} change={change} />
            ))}
          </ul>
        </section>
      ) : null}

      {routeGroups.length > 0 ? (
        <section className="audit-entry__section">
          <h3 className="audit-entry__heading">Routes</h3>
          <ul className="audit-entry__changes">
            {routeGroups.map(({ action, routes }) => (
              <li key={action} className="audit-entry__change">
                <strong className="audit-entry__field">{SUB_ACTION_LABELS[action]}</strong>:{' '}
                {routes.map((route) => route.label).join(', ')}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {snapshot !== undefined ? (
        <section className="audit-entry__section">
          <h3 className="audit-entry__heading">Record</h3>
          <details className="audit-entry__more">
            <summary>Show the whole record</summary>
            <pre className="audit-entry__value">{formatAuditValue(snapshot)}</pre>
          </details>
        </section>
      ) : null}

      {meta ? (
        <section className="audit-entry__section">
          <h3 className="audit-entry__heading">More</h3>
          <pre className="audit-entry__value">{formatAuditValue(meta)}</pre>
        </section>
      ) : null}
    </Modal>
  );
}

export default AuditEntryDialog;
