// Flag stripe colours for the Pride background.
export const FLAGS = {
  soft: { name: 'Soft rainbow', colors: ['#E66A9F', '#EC9C55', '#E8D56C', '#A3CD68', '#5896D2', '#9767B8'] },
  progress: { name: 'Progress', colors: ['#E40303', '#FF8C00', '#FFED00', '#008026', '#24408E', '#732982', '#5BCEFA', '#F5A9B8', '#FFFFFF', '#613915'] },
  rainbow: { name: 'Rainbow', colors: ['#E40303', '#FF8C00', '#FFED00', '#008026', '#24408E', '#732982'] },
  trans: { name: 'Trans', colors: ['#5BCEFA', '#F5A9B8', '#FFFFFF', '#F5A9B8', '#5BCEFA'] },
  lesbian: { name: 'Lesbian', colors: ['#D52D00', '#FF9A56', '#FFFFFF', '#D362A4', '#A30262'] },
  bi: { name: 'Bi', colors: ['#D60270', '#D60270', '#9B4F96', '#0038A8', '#0038A8'] },
  pan: { name: 'Pan', colors: ['#FF218C', '#FFD800', '#21B1FF'] },
  nonbinary: { name: 'Non-binary', colors: ['#FCF434', '#FFFFFF', '#9C59D1', '#5C5C5C'] },
  ace: { name: 'Ace', colors: ['#3A3A3A', '#A3A3A3', '#FFFFFF', '#800080'] },
};
export const flagColors = (id) => (FLAGS[id] || FLAGS.soft).colors;
