// Local planning tools for paired phones.
globalThis.createTabletopControls = ({bar,status,game}) => {
  const el=(tag,text)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;return n;};
  const button=(text,fn)=>{const b=el('button',text);b.type='button';b.className='button button-ghost';b.onclick=fn;return b;};
  let focusNonce=null;
  const planner=el('dialog'),planTitle=el('h2','Private reminder'),cardLabel=el('label','Card'),cards=el('select'),sectorLabel=el('label','Sector'),sector=el('input'),planNote=el('p','This reminder never plays itself. Recheck the map, then choose your action when its timing allows.');
  planner.id='tabletop-planner';planner.className='tabletop-dialog';cards.id='tabletop-plan-card';sector.id='tabletop-plan-sector';sector.placeholder='For example: 0,0';
  cardLabel.append(cards);sectorLabel.append(sector);
  planner.append(planTitle,cardLabel,sectorLabel,planNote,button('Inspect this sector',()=>{if(game()?.inspectSector?.(sector.value.trim()))planner.close();else planNote.textContent='Choose a map sector, and finish or cancel your current selection before inspecting it.';}),button('Keep reminder',()=>planner.close()));document.body.append(planner);
  const planButton=button('Plan privately',()=>{if(!sector.value&&game()?.selectedSector?.())sector.value=game().selectedSector();planner.showModal();});planButton.id='tabletop-plan';bar.append(planButton);
  const suggestion=button('',()=>{if(!game()?.inspectSector?.(suggestion.dataset.coord))status.textContent='Finish or cancel your private selection, then inspect the suggested sector.';});suggestion.hidden=true;suggestion.id='tabletop-suggestion';bar.append(suggestion);
  return {
    update(view){
      const selected=cards.value,hand=view.state.players[view.seat].hand;
      cards.replaceChildren(el('option','Choose a card'));
      cards.firstChild.value='';
      for(const card of hand){const option=el('option',game()?.cardName?.(card.id)||card.key);option.value=card.id;cards.append(option);}
      if(selected&&!hand.some(c=>c.id===selected)){const old=el('option','Reminder card is no longer in your hand');old.value=selected;cards.append(old);}
      cards.value=selected;
      const focus=view.board_focus;
      if(focus&&focus.nonce!==focusNonce){focusNonce=focus.nonce;suggestion.hidden=false;suggestion.dataset.coord=focus.coord;suggestion.textContent=`Board: inspect ${focus.coord}`;
        if(!planner.open)game()?.inspectSector?.(focus.coord);
      }else if(!focus)suggestion.hidden=true;
    }
  };
};
