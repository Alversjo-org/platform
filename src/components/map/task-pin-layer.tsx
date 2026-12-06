'use client';

import L from 'leaflet';
import { Marker, Pane, Popup } from 'react-leaflet';
import type { TaskPin } from '@/lib/tasks/map-pins';

export const TASK_STATUS_COLOR: Record<TaskPin['status'], string> = { backlog: '#94a3b8', doing: '#f59e0b', done: '#22c55e' };
const STATUS_LABEL: Record<TaskPin['status'], string> = { backlog: 'Backlog', doing: 'Doing', done: 'Done' };

const icons = new Map<string, L.DivIcon>();
function pinIcon(status: TaskPin['status']): L.DivIcon {
  let icon = icons.get(status);
  if (!icon) {
    // A square badge with a "T": distinct from the round feature dots, and not colour alone.
    icon = L.divIcon({
      className: 'map-task-pin',
      iconSize: [24, 24],
      html: `<span aria-hidden="true" style="display:flex;width:24px;height:24px;align-items:center;justify-content:center;border-radius:6px;border:2px solid #fff;background:${TASK_STATUS_COLOR[status]};color:#111;font:700 13px/1 sans-serif">T</span>`,
    });
    icons.set(status, icon);
  }
  return icon;
}

/** One keyboard-focusable marker per task; its popup links to the card. Browser-only. */
export function TaskPinLayer({ pins }: { pins: TaskPin[] }) {
  return (
    <>
      <Pane name="task-pins" style={{ zIndex: 460 }} />
      {pins.map((p) => (
        <Marker key={p.taskId} position={[p.lat, p.lon]} icon={pinIcon(p.status)} pane="task-pins"
          title={`Task: ${p.title} (${STATUS_LABEL[p.status]})`} alt={`Task: ${p.title}`} keyboard>
          <Popup>
            <div className="map-popup">
              <strong className="map-popup-title">{p.title}</strong>
              <div className="map-popup-kind">{STATUS_LABEL[p.status]}</div>
              <a className="map-popup-edit" href={`/tasks?card=${encodeURIComponent(p.taskId)}`}>Open task</a>
            </div>
          </Popup>
        </Marker>
      ))}
    </>
  );
}
