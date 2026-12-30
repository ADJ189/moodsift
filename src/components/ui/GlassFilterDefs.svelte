<!-- Single root SVG filter definitions for Liquid Glass optical refraction.
     Zero external dependencies. Referenced via `backdrop-filter: url(#ms-glass-refract)`
     strictly on Blink Desktop, and via element-level `filter: url(#ms-glass-refract)`
     on owned hero artwork clone layers in Safari/WebKit and Firefox/Gecko. -->
<svg
  class="visually-hidden"
  width="0"
  height="0"
  aria-hidden="true"
  focusable="false"
>
  <defs>
    <filter
      id="ms-glass-refract"
      x="-4%"
      y="-4%"
      width="108%"
      height="108%"
      color-interpolation-filters="sRGB"
    >
      <feTurbulence
        type="fractalNoise"
        baseFrequency="0.012 0.018"
        numOctaves="2"
        seed="7"
        result="ms-noise"
      />
      <feGaussianBlur in="ms-noise" stdDeviation="2.2" result="ms-soft" />
      <feDisplacementMap
        in="SourceGraphic"
        in2="ms-soft"
        scale="14"
        xChannelSelector="R"
        yChannelSelector="G"
      />
    </filter>
  </defs>
</svg>
