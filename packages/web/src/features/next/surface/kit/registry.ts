import type { ComponentType } from 'react';
import type { KitName } from '@conclave/core/surface/spec';
import type { Part } from './bindings';
import { Choice, Curve, Numeric } from './components/Inputs';
import { Photo } from './components/Photo';
import { Playback } from './components/Playback';
import { Board, Chart, Graph, Log, Metric, Progress, Table, Timeline } from './components/Data';
import { Button, Layout, Text } from './components/Layout';

export const registry: Record<KitName, ComponentType<Part>> = {
  Slider: Numeric, Dial: Numeric, Number: Numeric, Range: Numeric, Curve,
  Toggle: Choice, Select: Choice, Segmented: Choice, Color: Choice, TextField: Choice,
  Image: Photo, Compare: Photo, Waveform: Playback, Video: Playback,
  Board, Chart, Graph, Log, Metric, Progress, Table, Timeline,
  Button, Text, Buttons: Layout, Group: Layout, Sheet: Layout, Tabs: Layout, Split: Layout,
};
