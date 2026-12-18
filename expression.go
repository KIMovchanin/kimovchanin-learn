package main

import (
	"math/big"
	"regexp"
	"slices"
	"strings"
)

// Sparse polynomials. Repeated letters encode powers. Extra runes represent
// square roots of primes, so pairs of equal radicals reduce to integers.
type polynomial map[string]*big.Rat
type fraction struct{ n, d polynomial }
type expressionParser struct {
	s      string
	budget int
}
type mathLimit struct{}

func requireMath(ok bool) {
	if !ok {
		panic(mathLimit{})
	}
}
func one() polynomial { return polynomial{"": big.NewRat(1, 1)} }
func (p *expressionParser) product(a, b polynomial) polynomial {
	out := polynomial{}
	for x, u := range a {
		for y, v := range b {
			p.budget--
			requireMath(p.budget >= 0)
			r := []rune(x + y)
			requireMath(len(r) <= 80)
			slices.Sort(r)
			z := new(big.Rat).Mul(u, v)
			m := r[:0]
			for _, c := range r {
				if c > 127 && len(m) > 0 && m[len(m)-1] == c {
					m = m[:len(m)-1]
					z.Mul(z, big.NewRat(int64(c-128), 1))
				} else {
					m = append(m, c)
				}
			}
			k := string(m)
			if t := out[k]; t != nil {
				z.Add(z, t)
			}
			requireMath(z.Num().BitLen()+z.Denom().BitLen() < 2048)
			if z.Sign() != 0 {
				out[k] = z
			} else {
				delete(out, k)
			}
			requireMath(len(out) <= 256)
		}
	}
	return out
}
func (p *expressionParser) mul(a, b fraction) fraction {
	return fraction{p.product(a.n, b.n), p.product(a.d, b.d)}
}
func (p *expressionParser) take(t string) bool {
	if !strings.HasPrefix(p.s, t) {
		return false
	}
	p.s = p.s[len(t):]
	return true
}
func (p *expressionParser) sum() fraction {
	a := p.term()
	for len(p.s) > 0 && strings.ContainsAny(p.s[:1], "+-") {
		minus := p.take("-")
		if !minus {
			p.take("+")
		}
		b := p.term()
		left := p.product(a.n, b.d)
		for k, v := range p.product(b.n, a.d) {
			if minus {
				v.Neg(v)
			}
			if u := left[k]; u != nil {
				v.Add(u, v)
			}
			if v.Sign() == 0 {
				delete(left, k)
			} else {
				left[k] = v
			}
		}
		a = fraction{left, p.product(a.d, b.d)}
	}
	return a
}
func (p *expressionParser) term() fraction {
	a := p.factor()
	for len(p.s) > 0 {
		div := p.take("/")
		if !div && !p.take("*") && p.s[0] != '(' && !(p.s[0] >= 'a' && p.s[0] <= 'z') {
			break
		}
		b := p.factor()
		if div {
			requireMath(len(b.n) > 0)
			b.n, b.d = b.d, b.n
		}
		a = p.mul(a, b)
	}
	return a
}
func (p *expressionParser) factor() fraction {
	if p.take("-") {
		a := p.factor()
		for _, v := range a.n {
			v.Neg(v)
		}
		return a
	}
	if p.take("+") {
		return p.factor()
	}
	a := fraction{one(), one()}
	switch {
	case p.take("("):
		a = p.sum()
		requireMath(p.take(")"))
	case p.take("sqrt"):
		group := p.take("(")
		var b fraction
		if group {
			b = p.sum()
			requireMath(p.take(")"))
		} else {
			b = p.factor()
		}
		n, d := b.n[""], b.d[""]
		requireMath(len(b.n) <= 1 && len(b.d) == 1 && d != nil)
		if len(b.n) == 0 {
			a.n = polynomial{}
			break
		}
		requireMath(n != nil)
		v := new(big.Rat).Quo(n, d)
		requireMath(v.Sign() > 0 && v.Num().BitLen() <= 24 && v.Denom().BitLen() <= 24)
		z := new(big.Rat).Inv(new(big.Rat).SetInt(v.Denom()))
		k := ""
		for _, x := range []int64{v.Num().Int64(), v.Denom().Int64()} {
			for i := int64(2); i*i <= x; i++ {
				for x%i == 0 {
					x /= i
					k += string(rune(i + 128))
				}
			}
			if x > 1 {
				requireMath(x < 1000000)
				k += string(rune(x + 128))
			}
		}
		a.n = p.product(polynomial{k: z}, one())
	case len(p.s) > 0 && p.s[0] >= 'a' && p.s[0] <= 'z':
		a.n = polynomial{p.s[:1]: big.NewRat(1, 1)}
		p.s = p.s[1:]
	default:
		i := 0
		for i < len(p.s) && strings.Contains("0123456789.", p.s[i:i+1]) {
			i++
		}
		requireMath(i > 0)
		v, ok := new(big.Rat).SetString(p.s[:i])
		requireMath(ok)
		p.s = p.s[i:]
		if v.Sign() == 0 {
			a.n = polynomial{}
		} else {
			a.n[""] = v
		}
	}
	if p.take("^") {
		group := p.take("(")
		neg := p.take("-")
		i, e := 0, 0
		for len(p.s) > 0 && p.s[0] >= '0' && p.s[0] <= '9' {
			e = e*10 + int(p.s[0]-'0')
			requireMath(e <= 32)
			p.s = p.s[1:]
			i++
		}
		requireMath(i > 0 && (!group || p.take(")")) && (e > 0 || len(a.n) > 0))
		if neg {
			requireMath(len(a.n) > 0)
			a.n, a.d = a.d, a.n
		}
		b := a
		a = fraction{one(), one()}
		for ; e > 0; e-- {
			a = p.mul(a, b)
		}
	}
	return a
}

var mathSymbols = strings.NewReplacer("−", "-", "×", "*", "·", "*", "÷", "/", "²", "^2", "³", "^3", "√", "sqrt", ",", ".", "х", "x", "у", "y", "$", "", `\sqrt`, "sqrt", `\cdot`, "*", `\times`, "*", `\left`, "", `\right`, "", `\(`, "", `\)`, "")
var latexFraction = regexp.MustCompile(`\\d?frac\{([^{}]+)\}\{([^{}]+)\}`)

func (p *expressionParser) parse(s string) fraction {
	requireMath(len(s) <= 500)
	s = mathSymbols.Replace(strings.Join(strings.Fields(s), ""))
	s = latexFraction.ReplaceAllString(s, "(($1)/($2))")
	p.s = strings.NewReplacer("{", "(", "}", ")").Replace(s)
	a := p.sum()
	requireMath(p.s == "" && len(a.d) > 0)
	return a
}
func expressionCheck(answer, key string) (valid, correct bool) {
	defer func() {
		if v := recover(); v != nil {
			if _, ok := v.(mathLimit); !ok {
				panic(v)
			}
			valid = false
			correct = false
		}
	}()
	p := expressionParser{budget: 10000}
	a, b := p.parse(answer), p.parse(key)
	x, y := p.product(a.n, b.d), p.product(b.n, a.d)
	if len(x) != len(y) {
		return true, false
	}
	for k, v := range x {
		if y[k] == nil || v.Cmp(y[k]) != 0 {
			return true, false
		}
	}
	return true, true
}
