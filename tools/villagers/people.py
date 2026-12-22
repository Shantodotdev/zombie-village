"""Who the villagers are: body, face, outfit (build.py) and colours (paint.py)."""
X = "expression/units/caucasian/"


def both(name, w, wr=None):
    """A left/right pair of face targets, never quite the same on both sides."""
    a, b = name.split("/")
    return {f"{a}/l-{b}": w, f"{a}/r-{b}": w * 0.9 if wr is None else wr}


def smile(w, wide=0.32):
    return {X + "eye-left-opened-up": wide, X + "eye-right-opened-up": wide * 0.92, X + "mouth-corner-puller": w, "mouth/mouth-angles-up": w * 0.5}


WHITE = dict(asian=0.0, caucasian=1.0, african=0.0)

PEOPLE = {
    "tomas": dict(  # fletcher, about 45
        seed=5, gender=1.0, age=0.655, muscle=0.62, weight=0.5, height=0.56, prop=0.6, race=WHITE,
        targets={**smile(0.36, 0.62), **both("eyes/eye-bag-incr", 0.15), "head/head-rectangular": 0.35, "head/head-oval": 0.2, "nose/nose-hump-incr": 0.35,
                 "nose/nose-scale-vert-incr": 0.2, "chin/chin-prominent-incr": 0.25, "chin/chin-width-incr": 0.2, **both("cheek/cheek-bones-incr", 0.35),
                 **both("cheek/cheek-volume-decr", 0.2), "nose/nose-point-width-incr": 0.2, "asym/asym-nose-1-l": 0.25, "asym/asym-brown-1-r": 0.3},
        shirt=dict(sleeve=1.12, roll=True, puff=0.013), trousers=True, boots=0.165, belt=False, apron="leather", collar=True,
        hair="short", beard="short", brow=1.0,
        look=dict(skin=(203, 156, 128), tan=0.75, red=0.8, wrinkle=0.62, freckle=0.1, iris=(88, 102, 106), hair=(92, 66, 46), grey=0.14, beardgrey=0.24,
                  lips=(172, 104, 92), shadow=0.35, shirt=(196, 184, 158), trousers=(92, 78, 62), boots=(74, 48, 30), apron=(122, 78, 46), hands=0.8)),
    "marta": dict(  # healer, about 50
        seed=12, gender=0.0, age=0.68, muscle=0.42, weight=0.56, height=0.5, prop=0.5, race=WHITE, cup=0.5,
        targets={**smile(0.40), "head/head-round": 0.35, "head/head-oval": 0.3, "chin/chin-width-decr": 0.1, "nose/nose-scale-horiz-incr": 0.1, "nose/nose-point-up": 0.15,
                 **both("cheek/cheek-volume-incr", 0.3), "mouth/mouth-lowerlip-volume-incr": 0.2, **both("eyes/eye-bag-incr", 0.12), "asym/asym-eye-3-l": 0.2, "asym/asym-mouth-1-r": 0.2, "torso/torso-scale-horiz-decr": 0.35, **both("hands/hand-scale-decr", 0.35)},
        shirt=dict(sleeve=1.93, roll=False, puff=0.007), trousers=False, skirt=0.07, boots=0.10, belt=False, apron="linen", shawl=True, collar=False,
        hair="kerchief", beard=None, brow=0.6,
        look=dict(skin=(214, 168, 142), tan=0.25, red=0.95, wrinkle=0.62, freckle=0.1, iris=(100, 112, 92), hair=(112, 92, 74), grey=0.4, beardgrey=0,
                  lips=(180, 104, 96), shadow=0, shirt=(86, 100, 108), skirt=(74, 62, 56), apron=(202, 192, 168), shawl=(118, 72, 58), scarf=(190, 172, 136), boots=(60, 42, 30), stocking=(150, 138, 118), hands=0.6)),
    "osric": dict(  # farmer, about 60
        seed=23, gender=1.0, age=0.765, muscle=0.5, weight=0.6, height=0.5, prop=0.45, race=WHITE,
        targets={**smile(0.38), "head/head-square": 0.3, "head/head-round": 0.25, "nose/nose-volume-incr": 0.35, "nose/nose-scale-horiz-incr": 0.35, **both("ears/ear-scale-incr", 0.4),
                 **both("cheek/cheek-volume-incr", 0.2), **both("eyes/eye-bag-incr", 0.25), "asym/asym-cheek-1-l": 0.3, "asym/asym-nose-2-r": 0.3, "asym/asym-jaw-1-l": 0.3},
        shirt=dict(sleeve=1.9, roll=False, puff=0.013), vest="waistcoat", trousers=True, boots=0.165, belt=False, collar=True, neckerchief=False,
        hair="fringe", hat="straw", beard="full", brow=1.3,
        look=dict(skin=(208, 160, 132), tan=0.65, red=0.8, wrinkle=0.85, freckle=0.25, iris=(96, 122, 138), hair=(146, 138, 126), grey=0.7, beardgrey=0.75,
                  lips=(164, 98, 86), shadow=0.2, shirt=(190, 176, 148), vest=(78, 78, 60), trousers=(88, 72, 54), boots=(66, 46, 30), hat=(196, 164, 104), hands=1.0)),
    "elsa": dict(  # cowherd, about 25
        seed=31, gender=0.0, age=0.5, muscle=0.5, weight=0.46, height=0.52, prop=0.65, race=WHITE, cup=0.45,
        targets={**smile(0.38), "head/head-oval": 0.4, "nose/nose-scale-horiz-decr": 0.2, "nose/nose-point-up": 0.25, "nose/nose-volume-decr": 0.15, **both("eyes/eye-scale-incr", 0.15),
                 "mouth/mouth-lowerlip-volume-incr": 0.25, "mouth/mouth-upperlip-volume-incr": 0.15, **both("cheek/cheek-bones-incr", 0.2), "asym/asym-mouth-1-l": 0.2, "asym/asym-brown-1-l": 0.2, "torso/torso-scale-horiz-decr": 0.3, **both("hands/hand-scale-decr", 0.35)},
        shirt=dict(sleeve=1.10, roll=True, puff=0.012), vest="bodice", trousers=False, skirt=0.13, boots=0.13, belt=False, collar=False,
        hair="braid", beard=None, brow=0.65,
        look=dict(skin=(222, 176, 150), tan=0.3, red=0.9, wrinkle=0.0, freckle=0.9, iris=(92, 108, 122), hair=(150, 108, 62), grey=0.0, beardgrey=0,
                  lips=(190, 106, 98), shadow=0, shirt=(208, 198, 174), vest=(62, 78, 92), skirt=(112, 66, 54), boots=(78, 52, 34), stocking=(172, 160, 138), hands=0.6)),
    "bram": dict(  # woodcutter, about 35, big
        seed=44, gender=1.0, age=0.585, muscle=0.88, weight=0.66, height=0.635, prop=0.55, race=WHITE,
        targets={**smile(0.32, 0.58), "head/head-square": 0.45, "chin/chin-width-incr": 0.4, "chin/chin-height-incr": 0.2, "nose/nose-width2-incr": 0.35, "nose/nose-scale-horiz-incr": 0.2,
                 "neck/neck-scale-horiz-incr": 0.3, "asym/asym-nose-3-l": 0.35, "asym/asym-ear-1-r": 0.3, **both("cheek/cheek-bones-incr", 0.2)},
        shirt=dict(sleeve=1.42, roll=True, puff=0.013), trousers=True, boots=0.185, belt=True, straps=True, collar=True,
        hair="short", beard="full_short", brow=1.25,
        look=dict(skin=(208, 158, 130), tan=0.75, red=0.95, wrinkle=0.28, freckle=0.3, iris=(98, 84, 58), hair=(104, 60, 34), grey=0.02, beardgrey=0.0,
                  lips=(174, 102, 90), shadow=0.3, shirt=(126, 54, 42), shirt2=(48, 42, 42), plaid=True, trousers=(70, 66, 60), boots=(62, 42, 28), hands=0.9)),
    "wren": dict(  # water carrier, 18-20
        seed=57, gender=0.68, age=0.475, muscle=0.5, weight=0.38, height=0.53, prop=0.7, race=dict(asian=0.12, caucasian=0.8, african=0.08), cup=0.1,
        targets={**smile(0.34), "head/head-oval": 0.3, "chin/chin-triangle": 0.15, **both("eyes/eye-scale-incr", 0.1), **both("ears/ear-wing-incr", 0.2), "nose/nose-scale-horiz-decr": 0.1,
                 "chin/chin-jaw-drop-incr": 0.15, "asym/asym-brown-2-l": 0.25, "asym/asym-mouth-2-r": 0.2},
        shirt=dict(sleeve=1.45, roll=False, puff=0.012), tunic=0.20, trousers=True, boots=0.12, belt="rope", collar=False,
        hair="tousled", beard=None, brow=0.9,
        look=dict(skin=(206, 158, 128), tan=0.45, red=0.8, wrinkle=0.0, freckle=0.35, iris=(86, 66, 44), hair=(58, 42, 32), grey=0.0, beardgrey=0,
                  lips=(178, 102, 90), shadow=0.04, shirt=(124, 122, 92), trousers=(98, 82, 64), boots=(88, 62, 42), hands=0.7)),
    "iris": dict(  # flower gatherer and lamplighter, about 25; built by iris.py, painted by iris_paint.py
        own=True, seed=71, gender=0.0, age=0.47, muscle=0.44, weight=0.42, height=0.555, prop=1.0, race=dict(asian=0.12, caucasian=0.88, african=0.0), cup=0.45,
        targets={**both("eyes/eye-scale-incr", 1.0), "nose/nose-scale-horiz-decr": 0.32, "nose/nose-volume-decr": 0.5, "nose/nose-point-up": 0.3, "nose/nose-point-width-decr": 0.3, "nose/nose-width1-decr": 0.2, "nose/nose-hump-decr": 0.35,
                 "nose/nose-scale-depth-decr": 0.35, "nose/nose-scale-vert-decr": 0.5, "nose/nose-flaring-decr": 0.3, "mouth/mouth-lowerlip-volume-incr": 0.4, "mouth/mouth-upperlip-volume-incr": 0.4, "mouth/mouth-cupidsbow-incr": 0.2,
                 "chin/chin-width-decr": 0.5, "chin/chin-jaw-drop-decr": 0.45, "chin/chin-triangle": 0.25, "chin/chin-bones-decr": 0.5, "chin/chin-height-decr": 0.45, "chin/chin-prominent-decr": 0.3, **both("cheek/cheek-volume-incr", 0.3), "head/head-oval": 0.1, "head/head-invertedtriangular": 0.2, "head/head-scale-horiz-decr": 0.95, "head/head-scale-vert-decr": 0.1, **both("cheek/cheek-bones-incr", 0.3), 
                 "eyebrows/eyebrows-trans-backward": 0.45, "forehead/forehead-nubian-incr": 0.15, "neck/neck-scale-horiz-decr": 0.35, "neck/neck-scale-depth-decr": 0.2, "neck/neck-scale-vert-decr": 0.5, **both("ears/ear-scale-decr", 0.3), **both("ears/ear-wing-decr", 0.4),
                 X + "mouth-corner-puller": 0.42, "mouth/mouth-angles-up": 0.28, X + "mouth-open": -0.12, "asym/asym-mouth-1-r": 0.12, "asym/asym-jaw-1-l": 0.1,
                 "torso/torso-scale-horiz-decr": 0.65, "torso/measure-shoulder-dist-decr": 1.0, **both("arms/upperarm-scale-horiz-decr", 0.35), **both("arms/upperarm-scale-depth-decr", 0.35), **both("hands/hand-scale-decr", 0.4)},
        shirt=dict(sleeve=1.62, roll=False, puff=0.006), vest="bodice", trousers=False, skirt=0.10, boots=0.10, belt=True, collar=False, hair="braid", beard=None, brow=0.7,
        look=dict(skin=(214, 160, 130), tan=0.2, red=0.9, wrinkle=0.0, freckle=0.55, iris=(116, 122, 82), hair=(92, 52, 35), grey=0.0, beardgrey=0, lips=(198, 108, 100), shadow=0,
                  shirt=(218, 208, 186), vest=(110, 118, 96), skirt=(94, 106, 118), shawl=(172, 112, 106), boots=(88, 58, 38), stocking=(196, 186, 166), hands=0.25)),
}
