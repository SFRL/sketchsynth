// Layer specs -> tf.sequential model, with per-layer output shapes / parameter counts and error location.
// Needs the global `tf`.

export const INPUT_SHAPE = [28, 28, 1];
const ACTS = ['relu', 'sigmoid', 'tanh', 'elu', 'linear'];

// params: number = numeric input with that default, array = dropdown (first entry is the default)
export const LAYER_TYPES = {
  Conv2D: { color: '#dbe8fb', factory: 'conv2d', params: { filters: 16, kernelSize: 3, activation: ACTS, padding: ['same', 'valid'] } },
  MaxPooling2D: { color: '#fbe9c8', factory: 'maxPooling2d', params: { poolSize: 2 } },
  Dropout: { color: '#e9dcf5', factory: 'dropout', params: { rate: 0.25 } },
  BatchNormalization: { color: '#dcf0e2', factory: 'batchNormalization', params: {} },
  Flatten: { color: '#e6e6e6', factory: 'flatten', params: {} },
  Dense: { color: '#f8d9d9', factory: 'dense', params: { units: 128, activation: ACTS } },
};

export const defaults = type => ({
  type,
  ...Object.fromEntries(Object.entries(LAYER_TYPES[type].params).map(([k, v]) => [k, Array.isArray(v) ? v[0] : v])),
});

const conv = (filters) => ({ ...defaults('Conv2D'), filters });
/** The current app model. */
export const defaultLayers = () => [conv(16), defaults('MaxPooling2D'), conv(32), defaults('MaxPooling2D'), conv(64), defaults('MaxPooling2D'),
  defaults('Flatten'), defaults('Dense')];

const make = ({ type, ...p }) => tf.layers[LAYER_TYPES[type].factory](p);

/**
 * Build the model for editable `specs` plus the fixed input and output (softmax over numClasses).
 * -> {model|null, rows, auto, out, total, error, errorAt}; rows[i] = {shape, params} for specs[i] (undefined if not reached),
 * auto = the implicit Flatten row (or null). On error the model is null and errorAt is the offending spec index.
 */
export function buildModel(specs, numClasses) {
  const model = tf.sequential();
  const result = { model, rows: [], auto: null, out: null, total: 0, error: null, errorAt: -1 };
  const add = layer => {
    model.add(layer);
    const shape = layer.outputShape.slice(1);
    if (shape.some(d => !(d >= 1))) throw new Error(`Output shape [${shape}] collapsed below 1`);
    return { shape, params: layer.countParams() };
  };
  let last = INPUT_SHAPE;
  const fail = (err, at) => Object.assign(result, { error: err.message, errorAt: at });
  try { model.add(tf.layers.inputLayer({ inputShape: INPUT_SHAPE })); } catch (err) { fail(err, -1); }
  specs.forEach((spec, i) => {
    if (result.error) return;
    try { result.rows[i] = add(make(spec)); last = result.rows[i].shape; } catch (err) { fail(err, i); }
  });
  if (!result.error) {
    try {
      if (last.length > 1) result.auto = add(tf.layers.flatten());
      result.out = add(tf.layers.dense({ units: numClasses, activation: 'softmax' }));
      result.total = model.countParams();
    } catch (err) { fail(err, specs.length); }
  }
  if (result.error) { try { model.dispose(); } catch { /* partially built */ } result.model = null; }
  return result;
}
