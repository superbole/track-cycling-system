import { buildWorkflowSteps, type WorkflowData } from "../lib/workflowGuidance";

export type WorkflowChecklistProps = {
  data: WorkflowData;
  /** Hide the link on the step for the screen the reader is already on. */
  currentScreen?: "programme";
};

/** Ordered steps from meeting details to closed start lists, with completion and links. */
export function WorkflowChecklist({ data, currentScreen }: WorkflowChecklistProps) {
  const steps = buildWorkflowSteps(data);
  const doneCount = steps.filter((step) => step.done).length;
  return (
    <section className="status workflow" data-testid="workflow-checklist">
      <h2 className="status__heading">Meeting checklist</h2>
      <p className="status__body status__body--compact">
        {doneCount} of {steps.length} steps done. Start lists can be prepared before or after you
        publish.
      </p>
      <ol className="workflow__steps">
        {steps.map((step, index) => {
          const state = step.done ? "done" : step.current ? "next" : "todo";
          const showLink =
            step.href != null &&
            !(currentScreen === "programme" && step.href.endsWith("/programme"));
          return (
            <li
              key={step.id}
              className={`workflow__step workflow__step--${state}`}
              data-testid={`workflow-step-${step.id}`}
              data-state={state}
              {...(step.current ? { "aria-current": "step" as const } : {})}
            >
              <span className="workflow__marker" aria-hidden>
                {step.done ? "✓" : index + 1}
              </span>
              <div className="workflow__body">
                <p className="workflow__title">
                  {step.title}
                  <span className="workflow__state">
                    {step.done ? " (done)" : step.current ? " (next)" : ""}
                  </span>
                </p>
                <p className="status__body status__body--compact">{step.detail}</p>
                {showLink && step.href ? (
                  <a className="button button--ghost button--small" href={step.href}>
                    {step.linkLabel}
                  </a>
                ) : null}
              </div>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
