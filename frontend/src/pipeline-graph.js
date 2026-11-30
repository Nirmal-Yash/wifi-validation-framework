const DEFAULT_OUTCOME = "SUCCESS";
export const PIPELINE_OUTCOMES = ["SUCCESS", "FAILURE", "COMPLETED"];

export function normalizePipelineSteps(steps) {
  if (!Array.isArray(steps)) return [];
  return steps.map((step, index) => ({
    ...step,
    depends_on: Array.isArray(step.depends_on)
      ? step.depends_on.map(item => ({ step_key: item.step_key, outcome: item.outcome }))
      : index === 0
        ? []
        : [{ step_key: steps[index - 1].key, outcome: DEFAULT_OUTCOME }],
  }));
}

export function findPipelineCycle(inputSteps) {
  const steps = normalizePipelineSteps(inputSteps);
  const byKey = new Map(steps.map(step => [step.key, step]));
  const state = new Map();
  const stack = [];

  function visit(key) {
    const currentState = state.get(key) || 0;
    if (currentState === 1) {
      const start = stack.indexOf(key);
      return [...stack.slice(start), key];
    }
    if (currentState === 2) return null;
    state.set(key, 1);
    stack.push(key);
    const step = byKey.get(key);
    for (const dependency of step?.depends_on || []) {
      if (!byKey.has(dependency.step_key)) continue;
      const cycle = visit(dependency.step_key);
      if (cycle) return cycle;
    }
    stack.pop();
    state.set(key, 2);
    return null;
  }

  for (const step of steps) {
    if (!state.get(step.key)) {
      const cycle = visit(step.key);
      if (cycle) return cycle;
    }
  }
  return null;
}

export function wouldCreatePipelineCycle(inputSteps, parentKey, childKey) {
  if (!parentKey || !childKey) return false;
  if (parentKey === childKey) return true;
  const steps = normalizePipelineSteps(inputSteps);
  const exists = steps.some(step => step.key === childKey);
  if (!exists) return false;
  const candidate = steps.map(step => {
    if (step.key !== childKey) return step;
    const dependencies = step.depends_on || [];
    if (dependencies.some(item => item.step_key === parentKey)) return step;
    return { ...step, depends_on: [...dependencies, { step_key: parentKey, outcome: DEFAULT_OUTCOME }] };
  });
  return Boolean(findPipelineCycle(candidate));
}

export function validatePipelineGraph(inputSteps) {
  const steps = normalizePipelineSteps(inputSteps);
  const errors = [];
  const keyCounts = new Map();
  for (const step of steps) {
    const key = String(step.key || "").trim();
    if (!key) {
      errors.push("Every workflow step must have a non-empty key.");
      continue;
    }
    keyCounts.set(key, (keyCounts.get(key) || 0) + 1);
  }
  const duplicateKeys = [...keyCounts.entries()].filter(([, count]) => count > 1).map(([key]) => key);
  if (duplicateKeys.length) {
    errors.push(`Duplicate step key(s): ${duplicateKeys.join(", ")}.`);
  }

  const knownKeys = new Set(keyCounts.keys());
  const unknownDependencies = [];
  const invalidOutcomes = [];
  let selfEdge = false;
  for (const step of steps) {
    for (const dependency of step.depends_on || []) {
      if (dependency.step_key === step.key) {
        selfEdge = true;
      } else if (!knownKeys.has(dependency.step_key)) {
        unknownDependencies.push(`${step.key} -> ${dependency.step_key}`);
      }
      if (!PIPELINE_OUTCOMES.includes(dependency.outcome)) {
        invalidOutcomes.push(`${step.key}:${dependency.outcome}`);
      }
    }
  }
  if (selfEdge) errors.push("A workflow step cannot depend on itself.");
  if (unknownDependencies.length) {
    errors.push(`Unknown prerequisite reference(s): ${unknownDependencies.join(", ")}.`);
  }
  if (invalidOutcomes.length) {
    errors.push(`Unsupported dependency outcome(s): ${invalidOutcomes.join(", ")}.`);
  }

  const cycle = findPipelineCycle(steps);
  if (cycle && !selfEdge) {
    errors.push(`Cycle detected in dependencies: ${cycle.join(" -> ")}.`);
  }

  const independentRoots = steps.filter(step => (step.depends_on || []).length === 0).map(step => step.key);
  if (steps.length && !independentRoots.length && !cycle) {
    errors.push("At least one step must have no prerequisites so execution can start.");
  }

  return {
    valid: errors.length === 0,
    errors,
    cycle,
    duplicateKeys,
    unknownDependencies,
    independentRoots,
  };
}

export function layoutPipelineGraph(inputSteps) {
  const steps = normalizePipelineSteps(inputSteps);
  const byKey = new Map(steps.map(step => [step.key, step]));
  const layers = new Map();
  const visiting = new Set();

  function getLayer(key) {
    if (layers.has(key)) return layers.get(key);
    if (visiting.has(key)) return 0;
    visiting.add(key);
    const step = byKey.get(key);
    const parents = (step?.depends_on || []).map(item => item.step_key).filter(parent => byKey.has(parent));
    const layer = parents.length ? Math.max(...parents.map(getLayer)) + 1 : 0;
    visiting.delete(key);
    layers.set(key, layer);
    return layer;
  }

  steps.forEach(step => getLayer(step.key));
  const rowsByLayer = new Map();
  steps.forEach(step => {
    const layer = layers.get(step.key) || 0;
    if (!rowsByLayer.has(layer)) rowsByLayer.set(layer, []);
    rowsByLayer.get(layer).push(step);
  });

  const positions = {};
  const orderedLayers = [...rowsByLayer.keys()].sort((a, b) => a - b);
  orderedLayers.forEach(layer => {
    rowsByLayer.get(layer).forEach((step, row) => {
      positions[step.key] = { x: 36 + layer * 270, y: 38 + row * 142, width: 228, height: 104 };
    });
  });
  const maxLayer = Math.max(0, ...orderedLayers);
  const maxRows = Math.max(1, ...[...rowsByLayer.values()].map(rows => rows.length));
  return {
    steps,
    positions,
    width: 36 + (maxLayer + 1) * 270,
    height: 38 + maxRows * 142,
    edges: steps.flatMap(step => (step.depends_on || []).map(dependency => ({
      from: dependency.step_key,
      to: step.key,
      outcome: dependency.outcome,
    })).filter(edge => positions[edge.from] && positions[edge.to])),
  };
}
