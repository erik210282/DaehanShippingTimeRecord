import test from 'node:test';
import assert from 'node:assert/strict';
import {formatRecordInput,recordTimes,resolveRecordTime,elapsedMinutes} from '../src/shipping/recordTimes.mjs';

test('editing an IDX preserves original timestamps and validates the reported load duration',()=>{
  const inicio='2026-12-17T15:51:20.439162+00:00';
  const fin='2026-12-17T16:00:34.899192+00:00';
  const record={hora_inicio:inicio,hora_fin:fin,horaInicio:formatRecordInput(inicio),horaFin:formatRecordInput(fin)};
  const {start,end,elapsed}=recordTimes(record);
  assert.equal(start,inicio);
  assert.equal(end,fin);
  assert.ok(Math.abs(elapsed-9.2410005)<0.0001);
  assert.ok(9.2410005 <= elapsed+0.01);
});
test('a changed visible minute saves the new timestamp, not the old one',()=>{
  const original='2026-12-17T15:51:20.439162+00:00';
  const edited=formatRecordInput(new Date(new Date(original).getTime()+60000));
  const saved=resolveRecordTime(edited,original);
  assert.notEqual(saved,original);
  assert.equal(formatRecordInput(saved),edited);
  assert.equal(new Date(saved).getSeconds(),0);
});
test('new records and invalid or backwards time ranges',()=>{
  const start=resolveRecordTime('2026-12-17T07:51',null);
  const end=resolveRecordTime('2026-12-17T08:00',null);
  assert.equal(elapsedMinutes(start,end),9);
  assert.equal(elapsedMinutes(end,start),null);
  assert.equal(elapsedMinutes(null,end),null);
  assert.equal(resolveRecordTime('',start),null);
});
