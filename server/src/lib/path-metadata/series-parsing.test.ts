import { describe, expect, it } from 'bun:test';
import { parseParentheticalSeries, stripLeadingIndexFromStem } from './series-parsing';

describe('parseParentheticalSeries', () => {
  it('parses standard parenthetical series formats', () => {
    expect(parseParentheticalSeries('Homecoming (Broken Universe #1)')).toEqual({
      title: 'Homecoming',
      series: 'Broken Universe',
      sequence: '1',
    });
    expect(parseParentheticalSeries('Homecoming (Book 1 of Broken Universe)')).toEqual({
      title: 'Homecoming',
      series: 'Broken Universe',
      sequence: '1',
    });
    expect(parseParentheticalSeries('Homecoming (Broken Universe 1)')).toEqual({
      title: 'Homecoming',
      series: 'Broken Universe',
      sequence: '1',
    });
  });

  it('does not parse X-of-Y part/disc indicators as a series name or sequence', () => {
    expect(parseParentheticalSeries('The Stormlight Archive 3 - Oathbringer (1 of 6)')).toEqual({
      title: 'The Stormlight Archive 3 - Oathbringer (1 of 6)',
      series: null,
      sequence: null,
    });
    expect(parseParentheticalSeries('Rhythm of War (Part 1 of 6)')).toEqual({
      title: 'Rhythm of War (Part 1 of 6)',
      series: null,
      sequence: null,
    });
    expect(parseParentheticalSeries('Words of Radiance [Disc 2 of 5]')).toEqual({
      title: 'Words of Radiance [Disc 2 of 5]',
      series: null,
      sequence: null,
    });
    expect(parseParentheticalSeries('Oathbringer (1/6)')).toEqual({
      title: 'Oathbringer (1/6)',
      series: null,
      sequence: null,
    });
  });

  it('does not treat a numeric total count in "(Book 1 of 10)" as a series name', () => {
    expect(parseParentheticalSeries('The Way of Kings (Book 1 of 10)')).toEqual({
      title: 'The Way of Kings',
      series: null,
      sequence: '1',
    });
  });
});

describe('stripLeadingIndexFromStem', () => {
  it('preserves leading omnibus ranges like 01-03 without collapsing to 1', () => {
    expect(
      stripLeadingIndexFromStem('01-03 Legion The Many Lives of Stephen Leeds (Unabridged)')
    ).toEqual({
      rest: 'Legion The Many Lives of Stephen Leeds (Unabridged)',
      sequence: '1-3',
    });
    expect(stripLeadingIndexFromStem('1-3 - The Complete Trilogy')).toEqual({
      rest: 'The Complete Trilogy',
      sequence: '1-3',
    });
    expect(stripLeadingIndexFromStem('[01-03] Legion Omnibus')).toEqual({
      rest: 'Legion Omnibus',
      sequence: '1-3',
    });
    expect(stripLeadingIndexFromStem('Books 1-3: Legion')).toEqual({
      rest: 'Legion',
      sequence: '1-3',
    });
  });

  it('preserves leading decimal indices like 01.5 and 0.5 without splitting at the dot', () => {
    expect(stripLeadingIndexFromStem('01.5 Stephen Leeds Death & Faxes Legion')).toEqual({
      rest: 'Stephen Leeds Death & Faxes Legion',
      sequence: '1.5',
    });
    expect(stripLeadingIndexFromStem('0.5 Secret History')).toEqual({
      rest: 'Secret History',
      sequence: '0.5',
    });
    expect(stripLeadingIndexFromStem('2.5 - Secret History')).toEqual({
      rest: 'Secret History',
      sequence: '2.5',
    });
    expect(stripLeadingIndexFromStem('01. Homecoming')).toEqual({
      rest: 'Homecoming',
      sequence: '1',
    });
  });

  it('does not mistake spaced title numbers or year ranges for omnibus ranges', () => {
    expect(stripLeadingIndexFromStem('01 - 12 Rules for Life')).toEqual({
      rest: '12 Rules for Life',
      sequence: '1',
    });
    expect(stripLeadingIndexFromStem('1984-1989 History of Europe')).toEqual({
      rest: '1984-1989 History of Europe',
      sequence: null,
    });
  });
});
