import type { WeightedLink } from '../../../../src/components/graph/map/layout'
import { describe, expect, it } from 'vitest'
import { alongRoute, backboneLinks, boundsOf, cardTitle, layoutOverview, layoutRegion, placeEdgeLabels, weightTiers, wrapText } from '../../../../src/components/graph/map/layout'

// One unit per character keeps the arithmetic readable.
const measure = (text: string): number => text.length

describe('wrapText', () => {
  it('breaks Latin text between words', () => {
    expect(wrapText('Merge uploaded documents', 14, 2, '', measure)).toEqual(['Merge uploaded', 'documents'])
  })

  it('breaks CJK text between any two characters', () => {
    expect(wrapText('建立遠端簽署任務', 4, 2, '', measure)).toEqual(['建立遠端', '簽署任務'])
  })

  it('ends with an ellipsis when it had to cut', () => {
    expect(wrapText('one two three four', 7, 2, '', measure)).toEqual(['one two', 'three…'])
  })
})

describe('cardTitle', () => {
  it('drops a trailing parenthetical in either width', () => {
    expect(cardTitle('簽署任務 (Signing Task)')).toBe('簽署任務')
    expect(cardTitle('Quick Signing（快速簽署）')).toBe('Quick Signing')
  })

  it('keeps a name that is only a parenthetical', () => {
    expect(cardTitle('(draft)')).toBe('(draft)')
  })
})

describe('weightTiers', () => {
  it('splits at the 40th and 80th percentiles', () => {
    const tierOf = weightTiers([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])
    expect([1, 3, 4, 7, 8, 10].map(tierOf)).toEqual([0, 0, 1, 1, 2, 2])
  })

  it('gives every region the middle tier when all are the same size', () => {
    const tierOf = weightTiers([5, 5, 5])
    expect(tierOf(5)).toBe(1)
  })
})

describe('backboneLinks', () => {
  it('keeps each end\'s two strongest links and every heavy one', () => {
    const links: WeightedLink[] = [
      { a: 'hub', b: 'x', weight: 1 },
      { a: 'hub', b: 'y', weight: 1 },
      { a: 'hub', b: 'z', weight: 2 },
      { a: 'p', b: 'q', weight: 5 },
    ]
    const kept = backboneLinks(links)
    expect(kept.has(links[3]!)).toBe(true)
    expect(kept.has(links[2]!)).toBe(true)
    // x and y each keep their only link, so nothing here is dropped.
    expect(kept.size).toBe(4)
  })
})

describe('layoutOverview', () => {
  it('places every box without overlap, the same way twice', () => {
    const boxes = ['a', 'b', 'c', 'd'].map(id => ({ id, w: 100, h: 40 }))
    const links = [{ a: 'a', b: 'b', weight: 3 }, { a: 'b', b: 'c', weight: 1 }]
    const first = layoutOverview(boxes, links, new Set(links))
    const second = layoutOverview(boxes, links, new Set(links))
    expect(first).toEqual(second)
    const placed = boxes.map(box => ({ ...box, ...first.get(box.id)! }))
    for (const a of placed) {
      for (const b of placed) {
        if (a === b)
          continue
        const overlapX = Math.abs(a.x - b.x) < (a.w + b.w) / 2
        const overlapY = Math.abs(a.y - b.y) < (a.h + b.h) / 2
        expect(overlapX && overlapY).toBe(false)
      }
    }
  })
})

describe('layoutRegion', () => {
  it('lays edges left to right and routes each one', () => {
    const laid = layoutRegion(
      [{ id: 'a', w: 180, h: 50 }, { id: 'b', w: 180, h: 50 }],
      [{ id: 'e1', from: 'a', to: 'b' }, { id: 'loop', from: 'a', to: 'a' }],
    )
    expect(laid.positions.get('a')!.x).toBeLessThan(laid.positions.get('b')!.x)
    expect(laid.routes.has('e1')).toBe(true)
    expect(laid.routes.has('loop')).toBe(false)
  })
})

describe('alongRoute', () => {
  it('finds the point a fraction of the route length along, across bends', () => {
    const route = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }]
    expect(alongRoute(route, 0.5)).toEqual({ x: 10, y: 0 })
    expect(alongRoute(route, 0.75)).toEqual({ x: 10, y: 5 })
  })
})

describe('boundsOf', () => {
  it('wraps boxes given by their centres, grown by the padding', () => {
    expect(boundsOf([{ x: 0, y: 0, w: 10, h: 4 }, { x: 20, y: 10, w: 10, h: 4 }], 1)).toEqual({ x: -6, y: -3, w: 32, h: 16 })
  })

  it('gives a unit box when there is nothing to wrap', () => {
    expect(boundsOf([], 10)).toEqual({ x: 0, y: 0, w: 1, h: 1 })
  })
})

describe('placeEdgeLabels', () => {
  const plate = { w: 20, h: 10 }
  const measure = (text: string): number => text.length * 6

  it('sets a label at the middle of its route when that spot is clear', () => {
    const laid = {
      positions: new Map([['a', { x: 0, y: 0 }], ['b', { x: 200, y: 0 }]]),
      routes: new Map([['e1', [{ x: 10, y: 0 }, { x: 190, y: 0 }]]]),
    }
    expect(placeEdgeLabels([{ id: 'e1', label: 'owns' }], laid, plate, measure)).toEqual([{ id: 'e1', text: 'owns', x: 100, y: 0 }])
  })

  it('moves a second label along its route rather than over the first, and leaves off an unlabelled edge', () => {
    const route = [{ x: 10, y: 0 }, { x: 190, y: 0 }]
    const laid = {
      positions: new Map([['a', { x: 0, y: 0 }], ['b', { x: 200, y: 0 }]]),
      routes: new Map([['e1', route], ['e2', route], ['e3', route]]),
    }
    const placed = placeEdgeLabels([{ id: 'e1', label: 'owns' }, { id: 'e2', label: 'uses' }, { id: 'e3', label: '' }], laid, plate, measure)
    expect(placed.map(label => label.id)).toEqual(['e1', 'e2'])
    expect(placed[1]!.x).not.toBe(placed[0]!.x)
  })
})
