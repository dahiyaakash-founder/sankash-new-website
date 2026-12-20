// Sample budgets are for exploring the calculator, never sale prices or inventory.
export const places = [
  {id:"maldives",name:"Maldives",cost:120000,caption:"Overwater hideaways"},
  {id:"bali",name:"Bali",cost:96000,caption:"Temples by the lake"},
  {id:"dubai",name:"Dubai",cost:108000,caption:"City lights at dusk"},
  {id:"thailand",name:"Thailand",cost:84000,caption:"Longtails and limestone cliffs"},
  {id:"kashmir",name:"Kashmir",cost:72000,caption:"A slow morning on Dal Lake"},
  {id:"goa",name:"Goa",cost:54000,caption:"Sunset on the coast"},
].map(p=>({...p,image:"/trips/"+p.id+".webp"}));
