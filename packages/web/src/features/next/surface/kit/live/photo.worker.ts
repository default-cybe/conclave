import { processPixels } from './photo';

let source: ImageData;
self.onmessage = ({ data }) => {
  if (data.image) source = data.image;
  const result = processPixels(new ImageData(source.data.slice(), source.width), data.adjust);
  self.postMessage(result, { transfer: [result.data.buffer] });
};
