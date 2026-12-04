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
  const stepIndex = new Map(steps.map((step, index) => [step.key, index]));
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

  const NODE_WIDTH = 228;
  const NODE_HEIGHT = 104;
  const COL_STRIDE = 340;
  const ROW_STRIDE = 148;
  const PAD_X = 44;
  const PAD_Y = 42;

  const orderedLayers = [...rowsByLayer.keys()].sort((a, b) => a - b);
  const rowIndexByKey = new Map();
  orderedLayers.forEach(layer => {
    const layerSteps = rowsByLayer.get(layer);
    if (layer > 0) {
      layerSteps.sort((a, b) => {
        const parentsA = (a.depends_on || []).map(dep => rowIndexByKey.get(dep.step_key)).filter(Number.isFinite);
        const parentsB = (b.depends_on || []).map(dep => rowIndexByKey.get(dep.step_key)).filter(Number.isFinite);
        const avgA = parentsA.length ? parentsA.reduce((sum, val) => sum + val, 0) / parentsA.length : (stepIndex.get(a.key) || 0);
        const avgB = parentsB.length ? parentsB.reduce((sum, val) => sum + val, 0) / parentsB.length : (stepIndex.get(b.key) || 0);
        return avgA - avgB || (stepIndex.get(a.key) || 0) - (stepIndex.get(b.key) || 0);
      });
    }
    layerSteps.forEach((step, row) => rowIndexByKey.set(step.key, row));
  });

  const maxLayer = Math.max(0, ...orderedLayers);
  const maxRows = Math.max(1, ...[...rowsByLayer.values()].map(rows => rows.length));
  const positions = {};
  orderedLayers.forEach(layer => {
    const layerSteps = rowsByLayer.get(layer);
    const verticalOffset = ((maxRows - layerSteps.length) * ROW_STRIDE) / 2;
    layerSteps.forEach((step, row) => {
      positions[step.key] = {
        x: PAD_X + layer * COL_STRIDE,
        y: Math.round(PAD_Y + verticalOffset + row * ROW_STRIDE),
        width: NODE_WIDTH,
        height: NODE_HEIGHT,
      };
    });
  });

  const rawEdges = steps.flatMap(step => (step.depends_on || []).map(dependency => ({
    from: dependency.step_key,
    to: step.key,
    outcome: dependency.outcome,
  })).filter(edge => positions[edge.from] && positions[edge.to]));

  const outGroups = new Map();
  const inGroups = new Map();
  for (const edge of rawEdges) {
    if (!outGroups.has(edge.from)) outGroups.set(edge.from, []);
    outGroups.get(edge.from).push(edge);
    if (!inGroups.has(edge.to)) inGroups.set(edge.to, []);
    inGroups.get(edge.to).push(edge);
  }
  for (const group of outGroups.values()) {
    group.sort((a, b) => positions[a.to].y - positions[b.to].y || a.to.localeCompare(b.to));
  }
  for (const group of inGroups.values()) {
    group.sort((a, b) => positions[a.from].y - positions[b.from].y || a.from.localeCompare(b.from));
  }
  const edges = rawEdges.map(edge => {
    const outList = outGroups.get(edge.from) || [edge];
    const inList = inGroups.get(edge.to) || [edge];
    return {
      ...edge,
      outIndex: Math.max(0, outList.indexOf(edge)),
      outCount: outList.length,
      inIndex: Math.max(0, inList.indexOf(edge)),
      inCount: inList.length,
    };
  });

  return {
    steps,
    positions,
    width: PAD_X * 2 + maxLayer * COL_STRIDE + NODE_WIDTH,
    height: PAD_Y * 2 + (maxRows - 1) * ROW_STRIDE + NODE_HEIGHT,
    edges,
  };
}
