'use client';

import { useEffect, useRef } from 'react';
import type { Frame } from './camera.ts';
import { Room, type Shot } from './room.ts';

interface Props {
  shot: Shot | null;
  company: number;
  /** How many letters of a table code are in. */
  typed: number;
  frame: Frame | null;
  felt: readonly string[];
  back: string;
  onReady: (isReady: boolean) => void;
}

/** One room for the whole visit, so the camera can travel from the menu to the table. */
export default function Backdrop({ shot, company, typed, frame, felt, back, onReady }: Props) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const room = useRef<Room>(null);
  useEffect(() => {
    try {
      room.current = new Room(canvas.current!, matchMedia('(prefers-reduced-motion: reduce)').matches);
    } catch {
      // No 3D here. The page has a still picture and a table of its own.
      return;
    }
    room.current.onReady = onReady;
    return () => {
      room.current!.destroy();
      room.current = null;
    };
  }, []);
  useEffect(() => room.current?.setLook(felt, back), [felt, back]);
  useEffect(() => room.current?.setCompany(company), [company]);
  useEffect(() => room.current?.setTyped(typed), [typed]);
  useEffect(() => room.current?.setFrame(frame), [frame]);
  useEffect(() => {
    if (shot) room.current?.go(shot);
  }, [shot]);
  return <canvas className="room" ref={canvas} aria-hidden="true" />;
}
