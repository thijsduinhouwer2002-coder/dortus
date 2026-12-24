/* Zet de meting om in gewone taal. Los van de pagina, zodat het in node te testen is. */
(function (root, maak) {
  if (typeof module === "object" && module.exports) module.exports = maak();
  else root.Advies = maak();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  const g = (n) => n.toLocaleString("en-US"), mv = (n, e, m) => g(n) + " " + (n === 1 ? e : m || e + "s");
  // Een .glb uit Blender heeft altijd open naden, ook als de mesh in Blender heel is (Knight, exportproef 24 dec). Dan (eigen)
  // beslist de telling na samenvoegen over de kop. Bij een ander bestand zijn de dubbele punten echt en telt de ruwe telling.
  // Beide tellingen en de stap samenvoegen staan er altijd. Zonder keuze volgt eigen de maker van het bestand.
  return function advies(r, eigen) {
    if (eigen === undefined) eigen = !!r.uitBlender;
    const som = (f) => r.stukken.reduce((a, s) => a + f(s), 0), R = (k) => som((s) => s.randen[k]), glb = r.soort === "glb", uitExport = glb && eigen;
    const rauw = som((s) => s.blind.delen), gelast = som((s) => s.blindGelast.delen), groter = som((s) => s.blindGelast.groter), split = som((s) => s.blindGelastGesplitst);
    const dubbel = som((s) => s.dubbel), delen = som((s) => s.randen.delen), helpt = rauw > 0 && dubbel > 0 && gelast < rauw; // samenvoegen haalt verborgen delen weg
    const alleenDubbel = helpt && !gelast, mis = gelast > 0, faalt = mis || (alleenDubbel && glb && !eigen && !!rauw);
    const kent = r.stukken.some((s) => s.zonderGewicht !== null && s.zonderGewicht !== undefined), zonder = som((s) => s.zonderGewicht || 0);
    const stappen = [], weten = [], over = r.over || [];
    const ziet = (n) => (r.rig ? "cannot see the nearest bone" : n === 1 ? "seems to lie behind another part" : "seem to lie behind another part");
    const twee = helpt ? `As the file is now, ${mv(rauw, "part")} ${ziet(rauw)}. After merging doubled points: ${mv(gelast, "hidden part")}.` : `${mv(rauw, "part")} of this mesh ${ziet(rauw)}.`;
    const schat = r.rig ? "" : " The file has no bones we can use, so this is an estimate.";
    const gewicht = !kent ? "" : zonder ? ` In this file, ${mv(zonder, "point")} ${zonder === 1 ? "has" : "have"} no weight, so the last parenting failed at least in part.` : (faalt ? "" : " Every point in this file already has a weight.");
    let kop, uitleg;
    if (faalt) {
      const n = som((s) => (uitExport || !helpt ? s.blindGelast : s.blind).punten);
      kop = r.rig ? "Automatic Weights will probably fail on this mesh" : "Automatic Weights may well fail on this mesh";
      uitleg = twee + schat + ` Blender gives ${n === 1 ? "a hidden point" : `those ${g(n)} points`} no weight, and often it stops with the Bone Heat error and leaves much more without weights.` + gewicht;
    } else if (alleenDubbel) {
      kop = zonder || !uitExport ? "Merge the doubled points first" : `${mv(rauw, "hidden part")} in this file, ${g(gelast)} after merging doubled points`;
      uitleg = twee + schat + gewicht + (zonder || !uitExport ? "" : " Did you download this model? Then your Blender scene probably has the doubled points too, and Automatic Weights can fail: start with step 1. Already merged them in Blender? Then the export split the seams again: go to step 2.");
    } else {
      kop = over.length ? "We found no hidden parts in the meshes we could check" : "We found no hidden parts in this mesh";
      uitleg = (r.rig ? "Every loose part we checked can see its nearest bone." : `No loose part seems to lie behind another one.${schat} It can miss small closed parts, such as a button on a coat.`) + gewicht + " If you still get the error, look at the bones first: see step 1.";
    }
    const botten = { t: mis ? "Then check the bones" : "Check the bones", w: "This page cannot see everything about your rig.", h: ["Bones that move the mesh should lie inside it, in the middle of the arm, leg or finger.", "Select each control bone (IK targets, poles) and untick Deform in the Bone tab.", "Select the mesh first, then Shift-click the armature, then Ctrl+P."] };
    const splits = (w) => ({ t: "Separate the loose parts", w, h: ["In Edit Mode press A, then P, and choose By Loose Parts.", "In Object Mode select all parts, Shift-click the armature last, press Ctrl+P and choose With Automatic Weights.", "Want one mesh again? Select all parts, Shift-click the body last and press Ctrl+J."] });

    if (helpt) stappen.push({ t: "Merge the doubled points", w: `${mv(dubbel, "point")} ${dubbel === 1 ? "sits" : "sit"} on top of another point, so the mesh is cut open along its seams. Merging them should bring the hidden parts from ${g(rauw)} down to ${g(gelast)}.`,
      h: ["Select the mesh (or all meshes of the character), press Tab for Edit Mode and press A to select everything.", "Press M and choose By Distance. Keep the distance small, so lips and fingers do not melt together."].concat(uitExport ? ["Blender shows how many points it removed. Zero? Then the export made them, and you can go to the next step."] : [], ["Press Tab, select the mesh, Shift-click the armature, press Ctrl+P and choose With Automatic Weights."]) });
    if (mis) stappen.push(splits((helpt ? `After merging, this mesh has ${mv(delen, "loose part")}.` : `This mesh has ${mv(delen, "loose part")}.`) + " As separate objects they no longer block each other." + (r.rig && !split ? " In our check, every part of this file can see a bone once it stands alone." : "")));
    else {
      stappen.push(botten);
      if (delen > r.stukken.length) stappen.push(splits(`${helpt ? "After merging, this" : "This"} mesh has ${mv(delen, "loose part")}. We found none that is blocked${helpt ? " then" : ""}, but this fix is quick, and it worked on both models we made for this error.`));
    }
    if (gelast && groter < gelast) stappen.push({ t: "Make the mesh and the rig bigger", w: `Some faces are so small that Blender's calculation skips them. At 10 times the size, the hidden parts that are left should go from ${g(gelast)} to ${g(groter)}.`,
      h: ["In Object Mode select the mesh and the armature. Press S, type 10 and press Enter.", "Parent with Automatic Weights.", "Worked? Select only the armature, press S, type 0.1 and press Enter."] });
    if (R("binnen") || R("tegen")) stappen.push({ t: "Turn the faces outwards", w: [R("binnen") ? `${mv(R("binnen"), "closed part")} ${R("binnen") === 1 ? "is" : "are"} inside out.` : "", R("tegen") ? `At ${mv(R("tegen"), "edge")} two neighbouring faces point in opposite directions.` : ""].filter(Boolean).join(" ") + " This rarely gives the error, but it can make the weights wrong without any warning.",
      h: (r.stukken.some((s) => s.spiegel) ? ["This model has a negative scale, and that turns it inside out. Apply the scale first: Ctrl+A > Scale."] : []).concat("In Edit Mode press A, then Shift+N (Mesh > Normals > Recalculate Outside).", "Turn on Face Orientation in the Viewport Overlays menu. Red on the outside of a closed body is still wrong: select it and use Mesh > Normals > Flip.") });
    if (R("nul") || R("dubbel") || R("veel")) stappen.push({ t: "Clean up faces that do not add up", w: [R("nul") ? `${mv(R("nul"), "face")} with no surface` : "", R("dubbel") ? `${mv(R("dubbel"), "face")} on top of the same face` : "", R("veel") ? `${mv(R("veel"), "edge")} shared by three or more faces` : ""].filter(Boolean).join(", ") + ".",
      h: ["In Edit Mode press A and choose Mesh > Clean Up > Degenerate Dissolve, then Delete Loose.", "For the edges: Select > Select All by Trait > Non Manifold, and leave only Multiple Faces ticked. Repair those by hand."] });
    if (mis) stappen.push(botten);
    stappen.push({ t: "Still failing? Two free ways that go further", w: "Both work around the part that goes wrong. Check the pose afterwards, and expect to paint some weights.", h: [
      ["Use a voxel copy: make a simple closed copy, let Blender weight that, and copy the weights to your character.", "See the steps in our guide", "/click-bind/gids/bone-heat-weighting-failed/#voxel"],
      ["Or use the free add-on Surface Heat Diffuse Skinning, which calculates the weights in its own way.", "See it on GitHub", "https://github.com/meshonline/Surface-Heat-Diffuse-Skinning"]] });

    if (R("open")) weten.push(`${mv(R("open"), "open edge")}. Hair, skirts and clothes often have them. They do not cause the error on their own.`);
    if (dubbel && !helpt) weten.push(`${mv(dubbel, "point")} on top of another point.${r.soort === "glb" ? " Most .glb files have these along the seams." : ""}`);
    if (r.maat < 0.1) weten.push(`The model is very small: ${r.maat.toPrecision(2)} units at its longest. Faces this small can drop out of the calculation.`);
    else if (r.maat > 50) weten.push(`The model is very large: ${g(Math.round(r.maat))} units at its longest. That does not cause the error, but check that the rig has the same size.`);
    const nietGezien = over.length ? `Not checked: ${mv(over.length, "mesh", "meshes")} that ${over.length === 1 ? "hangs" : "hang"} on a single bone and ${over.length === 1 ? "gets" : "get"} no weights (${over.slice(0, 5).join(", ")}${over.length > 5 ? ` and ${over.length - 5} more` : ""}).` : "";
    return { slecht: rauw > 0, faalt, opGelast: mis && uitExport, alleenDubbel, kop, uitleg, nietGezien, delen: som((s) => s.delen), rauw, gelast, stappen, weten };
  };
});
