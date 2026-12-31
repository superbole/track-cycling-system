import { RIDER_STATUS_LEGEND } from "@tcs/shared";

/** Explains all seven rider status codes on officials' screens. */
export function RiderStatusLegend() {
  return (
    <section className="status-legend" aria-label="Rider status codes" data-testid="status-legend">
      <h2 className="start-list-section__title">Status codes</h2>
      <dl>
        {RIDER_STATUS_LEGEND.map((item) => (
          <div key={item.code} data-testid={`status-legend-${item.code}`}>
            <dt>
              <strong>{item.code}</strong> {item.label}
            </dt>
            <dd>
              {item.rule} <em>Set by: {item.setBy}.</em>
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
