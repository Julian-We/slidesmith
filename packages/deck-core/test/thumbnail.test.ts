import { describe, expect, it } from 'vitest';
import { slideBackground } from '../src';
import { deck } from './helpers';

const section = (attrs: string) => deck(`<section ${attrs}>A</section>`).querySelector('section')!;

describe('slideBackground', () => {
  it('is null without background attributes', () => {
    expect(slideBackground(section('class="x"'))).toBeNull();
  });

  it('reads a colour and a gradient', () => {
    expect(slideBackground(section('data-background-color="#123456"'))).toMatchObject({
      color: '#123456',
      gradient: null,
      image: null,
    });
    expect(
      slideBackground(section('data-background-gradient="linear-gradient(red, blue)"'))?.gradient,
    ).toBe('linear-gradient(red, blue)');
  });

  it('reads an image with reveal defaults and options', () => {
    expect(slideBackground(section('data-background-image="assets/a b.png"'))).toEqual({
      color: null,
      gradient: null,
      image: 'url("assets/a%20b.png")',
      size: 'cover',
      position: 'center',
      repeat: 'no-repeat',
      opacity: null,
    });
    expect(
      slideBackground(
        section(
          'data-background-image="a.png, b.png" data-background-size="contain" data-background-position="top left" data-background-repeat="repeat" data-background-opacity="0.5"',
        ),
      ),
    ).toMatchObject({
      image: 'url("a.png"), url("b.png")',
      size: 'contain',
      position: 'top left',
      repeat: 'repeat',
      opacity: '0.5',
    });
  });

  it('escapes quotes in image URLs', () => {
    expect(slideBackground(section(`data-background-image='x".png'`))?.image).toBe(
      'url("x%22.png")',
    );
  });

  it('treats the data-background shorthand like reveal.js', () => {
    expect(slideBackground(section('data-background="#ff0000"'))?.color).toBe('#ff0000');
    expect(slideBackground(section('data-background="assets/bg.jpg"'))?.image).toBe(
      'url("assets/bg.jpg")',
    );
    expect(slideBackground(section('data-background="https://example.org/x"'))?.image).toBe(
      'url("https://example.org/x")',
    );
  });

  it('draws only the colour of video and iframe backgrounds', () => {
    expect(
      slideBackground(section('data-background-video="v.mp4" data-background-color="black"')),
    ).toMatchObject({ color: 'black', image: null });
    expect(slideBackground(section('data-background-iframe="https://example.org"'))).toBeNull();
  });
});
