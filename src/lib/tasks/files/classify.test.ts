import { describe, expect, it } from 'vitest'
import { classifyUpload, safeDownloadName, servedDownloadName } from './classify'

const ATT = { disposition: 'attachment', isImage: false } as const
const OCT = { storedType: 'application/octet-stream', ...ATT }
const b = (s: string) => Buffer.from(s, 'latin1')
const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(16)])
const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46])
const gif = b('GIF89a\x01\x00\x01\x00')
const webp = Buffer.concat([b('RIFF'), Buffer.from([1, 0, 0, 0]), b('WEBPVP8 ')])
const ftyp = (brand: string) => Buffer.concat([Buffer.from([0, 0, 0, 0x18]), b('ftyp' + brand), Buffer.alloc(12)])
const pdf = b('%PDF-1.7\n%...')
const zip = Buffer.from([0x50, 0x4b, 3, 4, 0, 0, 0, 0])
const run = (name: string, bytes: Buffer, declaredType = 'application/octet-stream') =>
  classifyUpload({ name, bytes, declaredType })

describe('classifyUpload sniffing', () => {
  it.each([
    ['png', png, 'image/png'],
    ['jpeg', jpeg, 'image/jpeg'],
    ['gif', gif, 'image/gif'],
    ['webp', webp, 'image/webp'],
    ['avif', ftyp('avif'), 'image/avif'],
    ['heic', ftyp('heic'), 'image/heic'],
    ['heif mif1', ftyp('mif1'), 'image/heic'],
  ])('%s is inline image', (_n, bytes, type) => {
    expect(run('x.bin', bytes)).toEqual({ storedType: type, disposition: 'inline', isImage: true })
  })

  it('real PNG declared octet-stream is inline', () => {
    expect(run('photo', png, 'application/octet-stream')).toEqual({
      storedType: 'image/png', disposition: 'inline', isImage: true,
    })
  })

  it('PDF with wrong extension is inline pdf, not image', () => {
    expect(run('report.txt', pdf, 'text/plain')).toEqual({
      storedType: 'application/pdf', disposition: 'inline', isImage: false,
    })
  })

  it('polyglot: PDF header followed by HTML is treated as PDF (inline); served as application/pdf with nosniff so it cannot run as HTML', () => {
    expect(run('a.pdf', b('%PDF-1.4\n<html><script>alert(1)</script>'))).toEqual({
      storedType: 'application/pdf', disposition: 'inline', isImage: false,
    })
  })
})

describe('classifyUpload dangerous content', () => {
  it('HTML declared image/png named a.png is attachment octet-stream', () => {
    expect(run('a.png', b('<html><script>alert(1)</script></html>'), 'image/png')).toEqual(OCT)
  })
  it('SVG declared image/png is attachment octet-stream', () => {
    expect(run('a.png', b('<svg xmlns="http://www.w3.org/2000/svg"><script/></svg>'), 'image/png')).toEqual(OCT)
  })
  it('SVG with XML prolog', () => {
    expect(run('a.png', b('<?xml version="1.0"?><svg/>'), 'image/svg+xml')).toEqual(OCT)
  })
  it('BOM-prefixed HTML', () => {
    expect(run('a.png', Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), b('  \n<!DOCTYPE HTML><p>')]), 'image/png')).toEqual(OCT)
  })
  it('whitespace and uppercase tags', () => {
    expect(run('note', b('\r\n\t <HTML>'), 'text/plain')).toEqual(OCT)
  })
  it.each(['a.HTML', 'a.htm', 'a.svg', 'a.xml', 'a.xhtml', 'A.SVG'])('extension %s is octet-stream attachment', (n) => {
    expect(run(n, b('hello'), 'text/html')).toEqual(OCT)
  })
  it('.png that is really a ZIP is attachment (zip type), never image', () => {
    expect(run('a.png', zip, 'image/png')).toEqual(OCT)
  })
  it('empty buffer is attachment octet-stream', () => {
    expect(run('a.png', Buffer.alloc(0), 'image/png')).toEqual(OCT)
  })
})

describe('classifyUpload extension fallback (always attachment)', () => {
  it.each([
    ['a.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
    ['a.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
    ['a.zip', 'application/zip'],
    ['a.CSV', 'text/csv'],
    ['a.txt', 'text/plain'],
    ['a.dwg', 'application/acad'],
  ])('%s', (name, type) => {
    expect(run(name, b('plain data'))).toEqual({ storedType: type, ...ATT })
  })
  it('unknown binary', () => {
    expect(run('blob.xyz', Buffer.from([1, 2, 3, 4]), 'image/png')).toEqual(OCT)
  })
  it('extension never makes png/pdf names inline', () => {
    expect(run('a.pdf', b('not a pdf'), 'application/pdf')).toEqual(OCT)
    expect(run('a.jpg', b('not a jpg'), 'image/jpeg')).toEqual(OCT)
  })
})

describe('safeDownloadName', () => {
  it('strips slashes, quotes, control chars', () => {
    const r = safeDownloadName('../a"b\n.pdf')
    expect(r).not.toMatch(/[\/\\"\n]/)
    expect(r).toBe('..ab.pdf')
  })
  it('caps at 120', () => {
    expect(safeDownloadName('a'.repeat(300))).toHaveLength(120)
  })
  it('does not split a surrogate pair at the cap', () => {
    const r = safeDownloadName('a'.repeat(119) + '\u{1F600}.pdf')
    expect(() => encodeURIComponent(r)).not.toThrow()
    expect(Array.from(r).length).toBeLessThanOrEqual(120)
    expect(r).toBe('a'.repeat(119) + '\u{1F600}')
  })
  it('drops lone surrogates in input', () => {
    expect(safeDownloadName('x\ud83dy.pdf')).toBe('xy.pdf')
  })
  it('never empty', () => {
    expect(safeDownloadName('')).toBe('file')
    expect(safeDownloadName('//"\n')).toBe('file')
  })
})

describe('servedDownloadName', () => {
  it('gives converted images a .webp name', () => {
    expect(servedDownloadName('IMG_0412.heic', 'image/webp')).toBe('IMG_0412.webp')
    expect(servedDownloadName('photo.JPG', 'image/webp')).toBe('photo.webp')
    expect(servedDownloadName('a.b.png', 'image/webp')).toBe('a.b.webp')
    expect(servedDownloadName('already.webp', 'image/webp')).toBe('already.webp')
  })
  it('appends .webp when there is no extension', () => {
    expect(servedDownloadName('scan', 'image/webp')).toBe('scan.webp')
    expect(servedDownloadName('', 'image/webp')).toBe('file.webp')
    expect(servedDownloadName('.heic', 'image/webp')).toBe('.heic.webp')
  })
  it('stays sanitised and within 120 code points', () => {
    const r = servedDownloadName('a'.repeat(200) + '.heic', 'image/webp')
    expect(Array.from(r).length).toBeLessThanOrEqual(120)
    expect(r.endsWith('.webp')).toBe(true)
    expect(servedDownloadName('../x"y\n.jpg', 'image/webp')).toBe('..xy.webp')
  })
  it('leaves non-image names unchanged', () => {
    expect(servedDownloadName('plan.pdf', 'application/pdf')).toBe('plan.pdf')
    expect(servedDownloadName('notes', 'application/octet-stream')).toBe('notes')
    expect(servedDownloadName('../a"b.pdf', 'application/pdf')).toBe(safeDownloadName('../a"b.pdf'))
  })
})
